// Real Postgres (DATABASE_URL_TEST). Creates its own users, auction and notifications and removes them afterwards.
import type { Pool } from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadTestConfig } from '../../bids/tests/testEnv';
import { createPool } from '../../config/pg';
import { createPgNotificationRepo } from '../pgRepo';

const config = loadTestConfig('Postgres notification repo tests');

describe.skipIf(!config)('Postgres notification repo (real test database)', () => {
	let pool: Pool;
	let me = 0;
	let other = 0;
	let auctionId = 0;
	const repo = () => createPgNotificationRepo(pool);

	/** `minutesAgo` fixes the order independently of insert order. */
	async function add(userId: number, minutesAgo: number, read = false): Promise<number> {
		const res = await pool.query<{ id: number }>(
			`INSERT INTO notifications (user_id, type, auction_id, read, created_at)
			VALUES ($1, 'outbid', $2, $3, now() - make_interval(mins => $4::int)) RETURNING id`,
			[userId, auctionId, read, minutesAgo],
		);
		return res.rows[0]!.id;
	}

	beforeAll(async () => {
		pool = createPool(config!);
		const users = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash)
			SELECT 'Note user', 'note-it-' || $1::text || '-' || g || '@example.test', 'x' FROM generate_series(1, 2) g RETURNING id`,
			[Date.now()],
		);
		[me, other] = users.rows.map((r) => r.id) as [number, number];
		const auction = await pool.query<{ id: number }>(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			VALUES ($1, 'Notification lot', 'men', 500, 50, 500, now() + interval '1 hour') RETURNING id`,
			[other],
		);
		auctionId = auction.rows[0]!.id;
		await pool.query(
			`INSERT INTO auction_images (auction_id, position, url) VALUES ($1, 1, '/uploads/second.png'), ($1, 0, '/uploads/cover.png')`,
			[auctionId],
		);
	});
	beforeEach(async () => {
		await pool.query('DELETE FROM notifications WHERE user_id = ANY($1::int[])', [[me, other]]);
	});
	afterAll(async () => {
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [other]); // notifications cascade
		await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [[me, other]]);
		await pool.end();
	});

	it('lists newest first with the auction title and cover image, only for that user', async () => {
		const old = await add(me, 10);
		const fresh = await add(me, 1, true);
		await add(other, 0);
		const res = await repo().list(me, 1);
		expect(res.total).toBe(2);
		expect(res.unreadCount).toBe(1);
		expect(res.rows.map((r) => r.id)).toEqual([fresh, old]);
		expect(res.rows[0]).toMatchObject({
			userId: me,
			type: 'outbid',
			auctionId,
			read: true,
			auctionTitle: 'Notification lot',
			image: '/uploads/cover.png',
		});
		expect(res.rows[0]!.createdAt).toBeInstanceOf(Date);
	});

	it('pages by 20 and keeps total and unreadCount on an empty page', async () => {
		for (let i = 0; i < 21; i++) await add(me, i);
		expect((await repo().list(me, 1)).rows).toHaveLength(20);
		expect((await repo().list(me, 2)).rows).toHaveLength(1);
		expect(await repo().list(me, 3)).toEqual({ rows: [], total: 21, unreadCount: 21 });
	});

	it("markRead changes only the owner's row and is repeatable", async () => {
		const mine = await add(me, 1);
		const theirs = await add(other, 1);
		expect(await repo().markRead(me, theirs)).toBeNull();
		expect(await repo().markRead(me, 2_000_000_000)).toBeNull();
		expect(await repo().markRead(me, mine)).toMatchObject({ id: mine, read: true, image: '/uploads/cover.png' });
		expect(await repo().markRead(me, mine)).toMatchObject({ id: mine, read: true });
		expect(await repo().unreadCount(other)).toBe(1);
	});

	it('markAllRead only touches the caller', async () => {
		await add(me, 1);
		await add(me, 2);
		await add(other, 1);
		await repo().markAllRead(me);
		expect(await repo().unreadCount(me)).toBe(0);
		expect(await repo().unreadCount(other)).toBe(1);
	});
});
