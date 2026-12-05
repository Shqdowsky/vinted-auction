// Real Postgres (DATABASE_URL_TEST). Creates its own users and auctions and removes them afterwards.
import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgBidStore } from '../../bids/pgBidStore';
import { loadTestConfig } from '../../bids/tests/testEnv';
import { createPool } from '../../config/pg';
import { createPgEndingStore } from '../pgStore';

const config = loadTestConfig('Postgres ending store tests');

describe.skipIf(!config)('Postgres ending store (real test database)', () => {
	let pool: Pool;
	let seller = 0;
	let ann = 0;
	let bob = 0;
	const store = () => createPgEndingStore(pool);

	async function makeAuction(endsIn = '-1 minute'): Promise<number> {
		const res = await pool.query<{ id: number }>(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			VALUES ($1, 'Ending lot', 'men', 500, 50, 500, now() + $2::interval) RETURNING id`,
			[seller, endsIn],
		);
		return res.rows[0]!.id;
	}
	const addBid = (auctionId: number, userId: number, amount: number) =>
		pool.query('INSERT INTO bids (auction_id, user_id, amount) VALUES ($1, $2, $3)', [auctionId, userId, amount]);
	const row = async (id: number) =>
		(await pool.query('SELECT status, winner_id, final_price, current_price, ended_at FROM auctions WHERE id = $1', [id])).rows[0]!;
	const notes = async (id: number) =>
		(await pool.query<{ user_id: number; type: string }>('SELECT user_id, type FROM notifications WHERE auction_id = $1 ORDER BY id', [id])).rows;

	beforeAll(async () => {
		pool = createPool(config!);
		const res = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash)
			SELECT (ARRAY['Seller', 'Ann', 'Bob'])[g], 'ending-it-' || $1::text || '-' || g || '@example.test', 'x'
			FROM generate_series(1, 3) g ORDER BY g RETURNING id`,
			[Date.now()],
		);
		[seller, ann, bob] = res.rows.map((r) => r.id) as [number, number, number];
	});
	afterAll(async () => {
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [seller]); // bids and notifications cascade
		await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [[seller, ann, bob]]);
		await pool.end();
	});

	it('the highest bid in Postgres wins, whatever the insert order; won and sold are saved', async () => {
		const id = await makeAuction();
		await pool.query(`INSERT INTO auction_images (auction_id, position, url) VALUES ($1, 0, '/uploads/e.png')`, [id]);
		await addBid(id, ann, 900);
		await addBid(id, bob, 700);
		const closed = await store().close(id);
		expect(closed!.result).toEqual({ auctionId: id, winner: { id: ann, name: 'Ann', avatar: null }, finalPrice: 900, status: 'ended' });
		expect(await row(id)).toMatchObject({ status: 'ended', winner_id: ann, final_price: 900, current_price: 900 });
		expect((await row(id)).ended_at).toBeInstanceOf(Date);
		expect(await notes(id)).toEqual([
			{ user_id: ann, type: 'won' },
			{ user_id: seller, type: 'sold' },
		]);
		expect(closed!.notifications.map((n) => [n.userId, n.type, n.read, n.auctionTitle, n.image])).toEqual([
			[ann, 'won', false, 'Ending lot', '/uploads/e.png'],
			[seller, 'sold', false, 'Ending lot', '/uploads/e.png'],
		]);
		expect(closed!.notifications[0]!.createdAt).toBeInstanceOf(Date);
	});

	it('without bids the auction is unsold and only the seller is told', async () => {
		const id = await makeAuction();
		const closed = await store().close(id);
		expect(closed!.result).toEqual({ auctionId: id, winner: null, finalPrice: null, status: 'unsold' });
		expect(await row(id)).toMatchObject({ status: 'unsold', winner_id: null, final_price: null, current_price: 500 });
		expect((await row(id)).ended_at).toBeInstanceOf(Date);
		expect(await notes(id)).toEqual([{ user_id: seller, type: 'unsold' }]);
	});

	it('a second run and an unknown auction change nothing', async () => {
		const id = await makeAuction();
		await addBid(id, ann, 600);
		await store().close(id);
		const before = await row(id);
		expect(await store().close(id)).toBeNull();
		expect(await store().close(2_000_000_000)).toBeNull();
		expect(await row(id)).toEqual(before);
		expect(await notes(id)).toHaveLength(2);
	});

	it('concurrent runs close it exactly once', async () => {
		const id = await makeAuction();
		await addBid(id, ann, 600);
		const results = await Promise.all(Array.from({ length: 8 }, () => store().close(id)));
		expect(results.filter(Boolean)).toHaveLength(1);
		expect(await notes(id)).toHaveLength(2);
	});

	it('waits for a bid transaction in flight and counts that bid', async () => {
		const id = await makeAuction();
		const bidder = await pool.connect();
		try {
			await bidder.query('BEGIN');
			await bidder.query('UPDATE auctions SET current_price = 800 WHERE id = $1', [id]);
			await bidder.query('INSERT INTO bids (auction_id, user_id, amount) VALUES ($1, $2, 800)', [id, bob]);
			const closing = store().close(id);
			await new Promise((r) => setTimeout(r, 300));
			await bidder.query('COMMIT');
			expect((await closing)!.result).toMatchObject({ status: 'ended', finalPrice: 800, winner: { id: bob } });
		} finally {
			bidder.release();
		}
	});

	it('a bid racing the close is either counted or refused, never stored on the closed auction', async () => {
		const bids = createPgBidStore(pool);
		for (let i = 0; i < 20; i++) {
			const id = await makeAuction();
			const [stored, closed] = await Promise.all([
				bids.record({ auctionId: id, userId: ann, amount: 600, endsAt: new Date(), outbidUserId: null }).then(
					() => true,
					() => false,
				),
				store().close(id),
			]);
			expect(closed!.result.status).toBe(stored ? 'ended' : 'unsold');
			const n = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM bids WHERE auction_id = $1', [id]);
			expect(n.rows[0]!.n).toBe(stored ? 1 : 0);
		}
	});

	it('findActiveEndsAt, listActive and findClosedIds', async () => {
		const open = await makeAuction('1 hour');
		const empty = await makeAuction('1 hour');
		const done = await makeAuction();
		await store().close(done);
		await addBid(open, ann, 900);
		await addBid(open, bob, 700);

		expect(await store().findActiveEndsAt(open)).toBeInstanceOf(Date);
		expect(await store().findActiveEndsAt(done)).toBeNull();
		expect(await store().findActiveEndsAt(2_000_000_000)).toBeNull();

		const active = await store().listActive();
		expect(active.find((a) => a.id === open)).toMatchObject({
			sellerId: seller,
			startPrice: 500,
			minIncrement: 50,
			currentPrice: 500,
			leaderId: ann,
			bidCount: 2,
		});
		expect(active.find((a) => a.id === empty)).toMatchObject({ leaderId: null, bidCount: 0 });
		expect(active.some((a) => a.id === done)).toBe(false);

		expect(await store().findClosedIds([open, done, 2_000_000_000, 99_999_999_999])).toEqual([done]);
		expect(await store().findClosedIds([])).toEqual([]);
	});
});
