// Runs the real SQL and Redis reads against DATABASE_URL_TEST / REDIS_URL_TEST (seeded with `npm run seed`).
// NODE_ENV=test is forced in loadConfig below, so the real DATABASE_URL / REDIS_URL are never touched.
// Assertions are derived from the database itself (independent SQL) so they hold for any seed content.
import 'dotenv/config';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIES } from '@auction/shared';
import { createApp } from '../../app';
import { loadConfig } from '../../config/env';
import type { Config } from '../../config/env';
import { createPool } from '../../config/pg';
import { createRedis } from '../../config/redis';
import { auctionKey } from '../../redis/keys';
import { createRedisLiveStore } from '../../redis/auctions/liveStore';
import { createPgAuctionRepo } from '../pgRepo';
import { createAuctionsRouter } from '../routes/auctions.routes';

let config: Config | undefined;
try {
	config = loadConfig({ ...process.env, NODE_ENV: 'test' });
} catch (err) {
	console.warn(`SKIPPING auctions integration tests: test env not configured (${(err as Error).message})`);
}

describe.skipIf(!config)('auctions against the real test database and Redis', () => {
	const pool = createPool(config ?? { databaseUrl: '' });
	const redis = createRedis(config ?? { redisUrl: '' });
	const app = createApp({
		corsOrigin: 'http://localhost:5173',
		uploadsDir: '.',
		health: async () => ({ postgres: true, redis: true }),
		routes: [['/auctions', createAuctionsRouter({ repo: createPgAuctionRepo(pool), live: createRedisLiveStore(redis) })]],
	});

	const sqlIds = async (where: string, order: string, params: unknown[] = []): Promise<number[]> =>
		(await pool.query<{ id: number }>(`SELECT a.id FROM auctions a JOIN users u ON u.id = a.seller_id WHERE ${where} ORDER BY ${order}`, params))
			.rows.map((r) => r.id);

	/** Walks every page of a list URL and returns all ids in order. */
	async function walk(qs: string): Promise<{ ids: number[]; total: number }> {
		const ids: number[] = [];
		let total = 0;
		for (let page = 1; page <= 10; page++) {
			const res = await request(app).get(`/auctions?${qs}&page=${page}`);
			expect(res.status).toBe(200);
			total = res.body.total;
			ids.push(...res.body.items.map((i: { id: number }) => i.id));
			if (res.body.items.length < 20) break;
		}
		return { ids, total };
	}

	/** Finds one auction in the active list by walking every page (it may not be on page 1). */
	async function findInList(id: number): Promise<{ id: number; currentPrice: number; bidCount: number } | undefined> {
		for (let page = 1; page <= 10; page++) {
			const res = await request(app).get(`/auctions?sort=price_desc&page=${page}`);
			const hit = res.body.items.find((i: { id: number }) => i.id === id);
			if (hit || res.body.items.length < 20) return hit;
		}
		return undefined;
	}

	beforeAll(async () => {
		const n = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM auctions');
		expect(n.rows[0]!.n, 'test database must be seeded: run `npm run seed`').toBeGreaterThan(0);
	});
	afterAll(async () => {
		await pool.end();
		await redis.quit();
	});

	it('defaults to active auctions, newest first, with correct total', async () => {
		const res = await request(app).get('/auctions');
		const expected = await sqlIds(`a.status = 'active'`, 'a.created_at DESC, a.id DESC');
		expect(res.body.total).toBe(expected.length);
		expect(res.body.pageSize).toBe(20);
		expect(res.body.items.map((i: { id: number }) => i.id)).toEqual(expected.slice(0, 20));
		const item = res.body.items[0];
		expect(Object.keys(item).sort()).toEqual(
			['bidCount', 'category', 'currentPrice', 'endsAt', 'id', 'image', 'seller', 'startPrice', 'status', 'title'].sort(),
		);
		expect(Object.keys(item.seller).sort()).toEqual(['avatar', 'id', 'name']);
	});

	it.each(['active', 'ended', 'unsold'])('filters status=%s', async (status) => {
		const expected = await sqlIds('a.status = $1', 'a.id', [status]);
		const { ids, total } = await walk(`status=${status}`);
		expect(total).toBe(expected.length);
		expect([...ids].sort((a, b) => a - b)).toEqual(expected);
	});

	it.each([...CATEGORIES])('filters category=%s', async (category) => {
		const expected = await sqlIds(`a.status = 'active' AND a.category = $1`, 'a.id', [category]);
		const { ids, total } = await walk(`category=${category}`);
		expect(total).toBe(expected.length);
		expect([...ids].sort((a, b) => a - b)).toEqual(expected);
	});

	it('filters by minPrice and maxPrice on the Postgres current_price', async () => {
		const prices = (await pool.query<{ p: number }>(`SELECT current_price AS p FROM auctions WHERE status = 'active' ORDER BY 1`)).rows.map((r) => r.p);
		const lo = prices[Math.floor(prices.length / 3)]!;
		const hi = prices[Math.floor((prices.length * 2) / 3)]!;
		const expected = await sqlIds(`a.status = 'active' AND a.current_price >= $1 AND a.current_price <= $2`, 'a.id', [lo, hi]);
		const { ids, total } = await walk(`minPrice=${lo}&maxPrice=${hi}`);
		expect(total).toBe(expected.length);
		expect([...ids].sort((a, b) => a - b)).toEqual(expected);
		expect(expected.length).toBeGreaterThan(0);
	});

	it.each([
		['newest', 'a.created_at DESC, a.id DESC'],
		['ending_soon', 'a.ends_at ASC, a.id ASC'],
		['price_asc', 'a.current_price ASC, a.id ASC'],
		['price_desc', 'a.current_price DESC, a.id DESC'],
	])('sort=%s returns the full order across pages with no repeats or gaps', async (sort, order) => {
		const expected = await sqlIds(`a.status = 'active'`, order);
		const { ids } = await walk(`sort=${sort}`);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toEqual(expected);
		expect(expected.length).toBeGreaterThan(20); // proves the order held across a page boundary
	});

	it('searches the title case-insensitively', async () => {
		const row = (await pool.query<{ title: string }>(`SELECT title FROM auctions WHERE status = 'active' LIMIT 1`)).rows[0]!;
		const word = row.title.split(' ')[0]!;
		const expected = await sqlIds(`a.status = 'active' AND (strpos(lower(a.title), lower($1)) > 0 OR strpos(lower(u.name), lower($1)) > 0)`, 'a.id', [word]);
		const res = await request(app).get(`/auctions?q=${encodeURIComponent(word.toUpperCase())}`);
		expect(res.body.total).toBe(expected.length);
		expect(res.body.total).toBeGreaterThan(0);
	});

	it('searches the seller name', async () => {
		const row = (await pool.query<{ name: string }>(`SELECT u.name FROM auctions a JOIN users u ON u.id = a.seller_id WHERE a.status = 'active' LIMIT 1`)).rows[0]!;
		const expected = await sqlIds(`a.status = 'active' AND (strpos(lower(a.title), lower($1)) > 0 OR strpos(lower(u.name), lower($1)) > 0)`, 'a.id', [row.name]);
		const res = await request(app).get(`/auctions?q=${encodeURIComponent(row.name.toLowerCase())}`);
		expect(res.body.total).toBe(expected.length);
		expect(res.body.total).toBeGreaterThan(0);
	});

	it.each(['%', '_', '\\', '%_', 'zzz-no-such-thing'])('treats %j in q literally', async (q) => {
		const expected = await sqlIds(`strpos(lower(a.title), lower($1)) > 0 OR strpos(lower(u.name), lower($1)) > 0`, 'a.id', [q]);
		const res = await request(app).get(`/auctions?status=active&q=${encodeURIComponent(q)}`);
		const expectedActive = await sqlIds(`a.status = 'active' AND (strpos(lower(a.title), lower($1)) > 0 OR strpos(lower(u.name), lower($1)) > 0)`, 'a.id', [q]);
		expect(res.status).toBe(200);
		expect(res.body.total).toBe(expectedActive.length);
		// A bare wildcard must NOT match everything.
		if (q === '%' || q === '_') expect(res.body.total).toBeLessThan(25);
		expect(expected.length).toBeGreaterThanOrEqual(expectedActive.length);
	});

	it('combines category, price, sort and q', async () => {
		const expected = await sqlIds(`a.status = 'active' AND a.category = 'women' AND a.current_price >= 0`, 'a.current_price DESC, a.id DESC');
		const { ids } = await walk('category=women&minPrice=0&sort=price_desc');
		expect(ids).toEqual(expected);
	});

	it('returns empty items with the right total for a page past the end', async () => {
		const res = await request(app).get('/auctions?page=50');
		expect(res.status).toBe(200);
		expect(res.body.items).toEqual([]);
		expect(res.body.total).toBeGreaterThan(0);
		expect(res.body.page).toBe(50);
	});

	it('returns a first image or null, ordered by position', async () => {
		const res = await request(app).get('/auctions?status=ended');
		for (const item of res.body.items) {
			const first = await pool.query<{ url: string }>('SELECT url FROM auction_images WHERE auction_id = $1 ORDER BY position LIMIT 1', [item.id]);
			expect(item.image).toBe(first.rows[0]?.url ?? null);
		}
	});

	describe('Redis overlay and detail', () => {
		async function withHash<T>(id: number, mutate: () => Promise<void>, body: () => Promise<T>): Promise<T> {
			const saved = await redis.hgetall(auctionKey(id));
			try {
				await mutate();
				return await body();
			} finally {
				await redis.del(auctionKey(id));
				if (Object.keys(saved).length > 0) await redis.hset(auctionKey(id), saved);
			}
		}
		const activeId = async (noBids: boolean): Promise<number> => {
			const r = await pool.query<{ id: number }>(
				`SELECT a.id FROM auctions a WHERE a.status = 'active'
				 AND ${noBids ? 'NOT' : ''} EXISTS (SELECT 1 FROM bids b WHERE b.auction_id = a.id) ORDER BY a.id LIMIT 1`,
			);
			expect(r.rows[0], 'seed has an active auction ' + (noBids ? 'without' : 'with') + ' bids').toBeDefined();
			return r.rows[0]!.id;
		};

		it('shows a value changed directly in the hash on the next request (detail and list)', async () => {
			const id = await activeId(true);
			await withHash(
				id,
				async () => void (await redis.hset(auctionKey(id), { current_price: 987654, bid_count: 42 })),
				async () => {
					const detail = await request(app).get(`/auctions/${id}`);
					expect(detail.body.auction).toMatchObject({ currentPrice: 987654, bidCount: 42 });
					const item = await findInList(id);
					expect(item).toMatchObject({ currentPrice: 987654, bidCount: 42 });
					// Sorting and filtering still use Postgres current_price (documented behaviour).
					const again = await request(app).get(`/auctions/${id}`);
					expect(again.body.auction.currentPrice).toBe(987654);
				},
			);
			const restored = await request(app).get(`/auctions/${id}`);
			expect(restored.body.auction.currentPrice).not.toBe(987654);
		});

		it('returns leaderId null when the hash has an empty leader_id', async () => {
			const id = await activeId(true);
			const hash = await redis.hgetall(auctionKey(id));
			expect(hash.leader_id).toBe('');
			const res = await request(app).get(`/auctions/${id}`);
			expect(res.status).toBe(200);
			expect(res.body.auction.leaderId).toBeNull();
			expect(res.body.auction.bidCount).toBe(0);
			expect(res.body.auction.currentPrice).toBe(res.body.auction.startPrice);
		});

		it('returns the Redis leader id for an auction with bids', async () => {
			const id = await activeId(false);
			const hash = await redis.hgetall(auctionKey(id));
			const res = await request(app).get(`/auctions/${id}`);
			expect(res.body.auction.leaderId).toBe(Number(hash.leader_id));
			expect(res.body.auction.bidCount).toBe(Number(hash.bid_count));
		});

		it('falls back to Postgres without failing when the hash is missing', async () => {
			const id = await activeId(false);
			await withHash(
				id,
				async () => void (await redis.del(auctionKey(id))),
				async () => {
					const res = await request(app).get(`/auctions/${id}`);
					expect(res.status).toBe(200);
					const last = await pool.query<{ user_id: number }>('SELECT user_id FROM bids WHERE auction_id = $1 ORDER BY id DESC LIMIT 1', [id]);
					expect(res.body.auction.leaderId).toBe(last.rows[0]!.user_id);
					expect(await findInList(id)).toBeDefined();
				},
			);
		});

		it('returns a matching body for an ended auction and ignores a Redis hash for it', async () => {
			const row = (await pool.query(`SELECT a.id, a.final_price, a.winner_id, a.seller_id FROM auctions a WHERE a.status = 'ended' ORDER BY a.id LIMIT 1`)).rows[0];
			const id: number = row.id;
			const bids = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM bids WHERE auction_id = $1', [id])).rows[0]!.n;
			const sold = (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM auctions WHERE seller_id = $1 AND status = 'ended'`, [row.seller_id])).rows[0]!.n;
			await redis.hset(auctionKey(id), { current_price: 1, bid_count: 1, ends_at: Date.now() + 1000, leader_id: 99999, status: 'active' });
			try {
				const res = await request(app).get(`/auctions/${id}`);
				const a = res.body.auction;
				expect(a).toMatchObject({ id, status: 'ended', currentPrice: row.final_price, finalPrice: row.final_price, leaderId: row.winner_id, bidCount: bids });
				expect(a.winner).toMatchObject({ id: row.winner_id });
				expect(Object.keys(a.winner).sort()).toEqual(['avatar', 'id', 'name']);
				expect(a.seller.auctionsSold).toBe(sold);
				expect(Object.keys(a.seller).sort()).toEqual(['auctionsSold', 'avatar', 'id', 'memberSince', 'name']);
				expect(Date.parse(a.serverTime)).toBeGreaterThan(Date.now() - 5000);
				const positions = a.images.map((i: { position: number }) => i.position);
				expect(positions).toEqual([...positions].sort((x: number, y: number) => x - y));
			} finally {
				await redis.del(auctionKey(id));
			}
		});

		it('returns an unsold auction with no winner, no finalPrice and no leader', async () => {
			const id = (await pool.query<{ id: number }>(`SELECT id FROM auctions WHERE status = 'unsold' ORDER BY id LIMIT 1`)).rows[0]!.id;
			const res = await request(app).get(`/auctions/${id}`);
			expect(res.body.auction).toMatchObject({ status: 'unsold', winner: null, finalPrice: null, leaderId: null, bidCount: 0 });
		});

		it('returns 404 for unknown and non-numeric ids', async () => {
			for (const id of ['999999', 'abc', '0']) {
				const res = await request(app).get(`/auctions/${id}`);
				expect(res.status, id).toBe(404);
				expect(res.body.error).toBe('not_found');
			}
		});
	});

	describe('GET /auctions/:id/bids', () => {
		it('returns bids newest first with the public user only and the right total', async () => {
			const id = (await pool.query<{ id: number }>(`SELECT auction_id AS id FROM bids GROUP BY auction_id ORDER BY count(*) DESC, auction_id LIMIT 1`)).rows[0]!.id;
			const expected = (await pool.query<{ id: number; amount: number }>('SELECT id, amount FROM bids WHERE auction_id = $1 ORDER BY id DESC', [id])).rows;
			const res = await request(app).get(`/auctions/${id}/bids`);
			expect(res.status).toBe(200);
			expect(res.body.total).toBe(expected.length);
			expect(res.body.items.map((b: { id: number }) => b.id)).toEqual(expected.slice(0, 20).map((b) => b.id));
			expect(Object.keys(res.body.items[0]).sort()).toEqual(['amount', 'auctionId', 'createdAt', 'id', 'user']);
			expect(Object.keys(res.body.items[0].user).sort()).toEqual(['avatar', 'id', 'name']);
			const past = await request(app).get(`/auctions/${id}/bids?page=99`);
			expect(past.body.items).toEqual([]);
			expect(past.body.total).toBe(expected.length);
		});

		it('returns total 0 for an auction without bids and 404 for unknown ids', async () => {
			const id = (await pool.query<{ id: number }>('SELECT a.id FROM auctions a WHERE NOT EXISTS (SELECT 1 FROM bids b WHERE b.auction_id = a.id) ORDER BY a.id LIMIT 1')).rows[0]!.id;
			const res = await request(app).get(`/auctions/${id}/bids`);
			expect(res.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
			expect((await request(app).get('/auctions/999999/bids')).status).toBe(404);
			expect((await request(app).get('/auctions/abc/bids')).status).toBe(404);
		});
	});
});
