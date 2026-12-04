// Real Postgres (DATABASE_URL_TEST). Creates its own users and auctions and removes them afterwards.
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool } from '../../config/pg';
import { UserNotFoundError } from '../../errors';
import { createPgBidStore } from '../pgBidStore';
import { loadTestConfig } from './testEnv';

const config = loadTestConfig('Postgres bid store tests');

describe.skipIf(!config)('Postgres bid store (real test database)', () => {
	let pool: Pool;
	let sellerId = 0;
	let bidderId = 0;
	const userIds: number[] = [];
	const store = () => createPgBidStore(pool);

	async function makeUser(name: string, avatar: string | null = null): Promise<number> {
		const res = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash, avatar) VALUES ($1, $2, 'x', $3) RETURNING id`,
			[name, `bid-store-${Date.now()}-${userIds.length}@example.test`, avatar],
		);
		userIds.push(res.rows[0]!.id);
		return res.rows[0]!.id;
	}

	async function makeAuction(): Promise<number> {
		const res = await pool.query<{ id: number }>(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			VALUES ($1, 'Bid store jacket', 'men', 500, 50, 500, now() + interval '1 hour') RETURNING id`,
			[sellerId],
		);
		return res.rows[0]!.id;
	}

	const auctionRow = async (id: number) =>
		(await pool.query<{ current_price: number; ends_at: Date }>('SELECT current_price, ends_at FROM auctions WHERE id = $1', [id])).rows[0]!;
	const bidCount = async (id: number) =>
		(await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM bids WHERE auction_id = $1', [id])).rows[0]!.n;

	beforeAll(async () => {
		pool = createPool(config!);
		sellerId = await makeUser('Store Seller');
		bidderId = await makeUser('Store Bidder', '/uploads/bidder.png');
	});
	afterAll(async () => {
		// bids go with their auctions (ON DELETE CASCADE); users last because auctions reference them.
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [sellerId]);
		await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [userIds]);
		await pool.end();
	});

	it('stores the bid and returns its id, time, the auction title and the public bidder', async () => {
		const id = await makeAuction();
		const endsAt = new Date(Date.now() + 2 * 3600_000);
		const rec = await store().record({ auctionId: id, userId: bidderId, amount: 700, endsAt, outbidUserId: null });
		expect(rec.outbid).toBeNull();
		expect(rec.id).toBeGreaterThan(0);
		expect(rec.createdAt).toBeInstanceOf(Date);
		expect(rec.auctionTitle).toBe('Bid store jacket');
		expect(rec.bidder).toEqual({ id: bidderId, name: 'Store Bidder', avatar: '/uploads/bidder.png' });
		const row = await auctionRow(id);
		expect(row.current_price).toBe(700);
		expect(row.ends_at.getTime()).toBe(endsAt.getTime());
		expect(await bidCount(id)).toBe(1);
	});

	it('never moves the price or the end time backwards (two bids that commit in the wrong order)', async () => {
		const id = await makeAuction();
		const later = new Date(Date.now() + 3 * 3600_000);
		const earlier = new Date(Date.now() + 2 * 3600_000);
		await store().record({ auctionId: id, userId: bidderId, amount: 900, endsAt: later, outbidUserId: null }); // B won the race in Redis...
		await store().record({ auctionId: id, userId: bidderId, amount: 700, endsAt: earlier, outbidUserId: null }); // ...but A commits second
		const row = await auctionRow(id);
		expect(row.current_price).toBe(900);
		expect(row.ends_at.getTime()).toBe(later.getTime());
		expect(await bidCount(id)).toBe(2); // the history keeps both (see the shortcut comment in the service)
	});

	it('a deleted user raises UserNotFoundError and leaves nothing behind', async () => {
		const id = await makeAuction();
		const before = await auctionRow(id);
		const err = await store()
			.record({ auctionId: id, userId: 2_000_000_000, amount: 900, endsAt: new Date(Date.now() + 5 * 3600_000), outbidUserId: sellerId })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(UserNotFoundError);
		expect(await bidCount(id)).toBe(0);
		expect(await auctionRow(id)).toEqual(before); // the auction row was not touched either
	});

	it('a missing auction is a plain error, not a 401: only user foreign keys are translated', async () => {
		const err = await store()
			.record({ auctionId: 2_000_000_000, userId: bidderId, amount: 900, endsAt: new Date(), outbidUserId: null })
			.catch((e: unknown) => e);
		expect(err).toBeInstanceOf(Error);
		expect(err).not.toBeInstanceOf(UserNotFoundError);
	});

	it('auctionExists says whether the auction row is there', async () => {
		const id = await makeAuction();
		expect(await store().auctionExists(id)).toBe(true);
		expect(await store().auctionExists(2_000_000_000)).toBe(false);
	});

	it('50 parallel inserts all land and the price ends at the maximum', async () => {
		const id = await makeAuction();
		const endsAt = new Date(Date.now() + 4 * 3600_000);
		const amounts = Array.from({ length: 50 }, (_, i) => 600 + i * 50);
		await Promise.all(amounts.map((amount) => store().record({ auctionId: id, userId: bidderId, amount, endsAt, outbidUserId: null })));
		expect((await auctionRow(id)).current_price).toBe(Math.max(...amounts));
		expect(await bidCount(id)).toBe(50);
	});

	const notes = async (auctionId: number) =>
		(await pool.query<{ user_id: number; type: string }>('SELECT user_id, type FROM notifications WHERE auction_id = $1', [auctionId])).rows;
	const bidOn = (auctionId: number, outbidUserId: number | null, userId = bidderId) =>
		store().record({ auctionId, userId, amount: 800, endsAt: new Date(Date.now() + 3600_000), outbidUserId });

	it('saves the outbid notification together with the bid and returns it', async () => {
		const id = await makeAuction();
		const leader = await makeUser('Old Leader');
		await pool.query(`INSERT INTO auction_images (auction_id, position, url) VALUES ($1, 0, '/uploads/c.png')`, [id]);
		const rec = await bidOn(id, leader);
		expect(rec.outbid).toMatchObject({
			userId: leader,
			type: 'outbid',
			auctionId: id,
			read: false,
			auctionTitle: 'Bid store jacket',
			image: '/uploads/c.png',
		});
		expect(rec.outbid!.createdAt).toBeInstanceOf(Date);
		expect(await notes(id)).toEqual([{ user_id: leader, type: 'outbid' }]);
	});

	it('never notifies the bidder or a previous leader who no longer exists (and the bid is still stored)', async () => {
		const id = await makeAuction();
		expect((await bidOn(id, bidderId)).outbid).toBeNull();
		expect((await bidOn(id, 2_000_000_000)).outbid).toBeNull();
		expect(await notes(id)).toEqual([]);
		expect(await bidCount(id)).toBe(2);
	});

	it.each(['unsold', 'ended'])('refuses a bid on an auction that is %s: no bid, no notification, row untouched', async (status) => {
		const id = await makeAuction();
		await pool.query(
			`UPDATE auctions SET status = $2, ended_at = now(),
			winner_id = CASE WHEN $2 = 'ended' THEN $3::int END, final_price = CASE WHEN $2 = 'ended' THEN 500 END WHERE id = $1`,
			[id, status, bidderId],
		);
		const before = await auctionRow(id);
		await expect(bidOn(id, sellerId)).rejects.toThrow(/not active/);
		expect(await bidCount(id)).toBe(0);
		expect(await notes(id)).toEqual([]);
		expect(await auctionRow(id)).toEqual(before);
	});

	it('waits for a close that holds the row lock and is then refused', async () => {
		const id = await makeAuction();
		const closer = await pool.connect();
		try {
			await closer.query('BEGIN');
			await closer.query('SELECT 1 FROM auctions WHERE id = $1 FOR UPDATE', [id]);
			let settled = false;
			const attempt = bidOn(id, null)
				.then(() => 'stored', () => 'refused')
				.finally(() => (settled = true));
			await new Promise((r) => setTimeout(r, 300));
			expect(settled).toBe(false); // blocked on the lock, not decided on a stale read
			await closer.query(`UPDATE auctions SET status = 'unsold', ended_at = now() WHERE id = $1`, [id]);
			await closer.query('COMMIT');
			expect(await attempt).toBe('refused');
			expect(await bidCount(id)).toBe(0);
		} finally {
			closer.release();
		}
	});
});
