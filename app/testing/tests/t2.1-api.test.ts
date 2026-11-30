/* eslint-disable @typescript-eslint/no-explicit-any -- JSON bodies and SQL rows are untyped in tests */
import type { ChildProcess } from 'node:child_process';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIES } from '@auction/shared';
import { readBackendEnv, TEST_API_URL, testBackendEnv } from '../helpers/env';
import { runBackendScript, startBackend, stop, waitForHttp } from '../helpers/proc';

// T2.1 + T2.2: read-only auction API against a clean seeded TEST database. Expected values come from SQL, not from the code under test.

const env = testBackendEnv();
const raw = readBackendEnv();
let pool: pg.Pool;
let redis: Redis;
let server: ChildProcess | undefined;

interface Res {
	status: number;
	body: any;
}
async function get(path: string): Promise<Res> {
	const res = await fetch(`${TEST_API_URL}${path}`);
	return { status: res.status, body: await res.json().catch(() => null) };
}
const sql = async <T = any>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];

const SUMMARY_KEYS = ['bidCount', 'category', 'currentPrice', 'endsAt', 'id', 'image', 'seller', 'startPrice', 'status', 'title'];
const DETAIL_KEYS = [
	'bidCount', 'category', 'createdAt', 'currentPrice', 'description', 'endsAt', 'finalPrice', 'id', 'images',
	'leaderId', 'minIncrement', 'seller', 'serverTime', 'startPrice', 'status', 'title', 'winner',
];

beforeAll(async () => {
	expect(raw.DATABASE_URL_TEST).not.toBe(raw.DATABASE_URL);
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST });
	redis = new Redis(raw.REDIS_URL_TEST);
	const mig = runBackendScript('migrate', [], env);
	expect(mig.code, mig.out).toBe(0);
	const seed = runBackendScript('seed', [], env);
	expect(seed.code, seed.out).toBe(0);
	server = startBackend(env);
	await waitForHttp(`${TEST_API_URL}/health`);
});

afterAll(async () => {
	stop(server);
	await pool?.end();
	redis?.disconnect();
});

describe('T2.1 GET /auctions defaults and filters', () => {
	it('defaults: active, newest, pageSize 20, correct total', async () => {
		const r = await get('/auctions');
		expect(r.status).toBe(200);
		const [{ n }] = await sql<{ n: number }>("SELECT count(*)::int n FROM auctions WHERE status='active'");
		expect(r.body.total).toBe(n);
		expect(r.body.page).toBe(1);
		expect(r.body.pageSize).toBe(20);
		expect(r.body.items).toHaveLength(Math.min(20, n));
		expect(r.body.items.every((i: any) => i.status === 'active')).toBe(true);
		const exp = await sql<{ id: number }>("SELECT id FROM auctions WHERE status='active' ORDER BY created_at DESC, id DESC LIMIT 20");
		expect(r.body.items.map((i: any) => i.id)).toEqual(exp.map((e) => e.id));
	});

	for (const status of ['active', 'ended', 'unsold']) {
		it(`status=${status}`, async () => {
			const r = await get(`/auctions?status=${status}`);
			const [{ n }] = await sql<{ n: number }>('SELECT count(*)::int n FROM auctions WHERE status=$1', [status]);
			expect(r.body.total).toBe(n);
			expect(r.body.items.every((i: any) => i.status === status)).toBe(true);
		});
	}

	for (const category of CATEGORIES) {
		it(`category=${category} alone and combined with each status`, async () => {
			for (const status of [undefined, 'active', 'ended', 'unsold']) {
				const r = await get(`/auctions?category=${category}${status ? `&status=${status}` : ''}`);
				const [{ n }] = await sql<{ n: number }>('SELECT count(*)::int n FROM auctions WHERE category=$1 AND status=$2', [category, status ?? 'active']);
				expect(r.status).toBe(200);
				expect(r.body.total, `${category}/${status}`).toBe(n);
				expect(r.body.items.every((i: any) => i.category === category)).toBe(true);
			}
		});
	}

	it('minPrice / maxPrice are inclusive at the boundaries', async () => {
		const rows = await sql<{ current_price: number }>("SELECT current_price FROM auctions WHERE status='active' ORDER BY current_price");
		const lo = rows[3]!.current_price;
		const hi = rows[rows.length - 4]!.current_price;
		for (const [qs, pred] of [
			[`minPrice=${lo}`, (p: number) => p >= lo],
			[`maxPrice=${hi}`, (p: number) => p <= hi],
			[`minPrice=${lo}&maxPrice=${hi}`, (p: number) => p >= lo && p <= hi],
			[`minPrice=${lo}&maxPrice=${lo}`, (p: number) => p === lo],
			['minPrice=0', () => true],
		] as const) {
			const r = await get(`/auctions?${qs}&sort=price_asc`);
			const expected = rows.filter((x) => pred(x.current_price)).length;
			expect(r.body.total, qs).toBe(expected);
			expect(r.body.items.length, qs).toBe(Math.min(20, expected));
		}
		expect((await get(`/auctions?minPrice=${hi}&maxPrice=${lo}`)).status).toBe(400);
	});

	it('price filter uses the stored Postgres price while the card shows the live Redis price (BUG-6, accepted)', async () => {
		const [a] = await sql<{ id: number; current_price: number }>("SELECT id, current_price FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		const key = `auction:${a!.id}`;
		const orig = await redis.hgetall(key);
		const live = a!.current_price + 7777;
		await redis.hset(key, 'current_price', String(live));
		try {
			const byStored = await get(`/auctions?minPrice=${a!.current_price}&maxPrice=${a!.current_price}`);
			const hit = byStored.body.items.find((i: any) => i.id === a!.id);
			expect(hit, 'filter must match the stored Postgres price').toBeDefined();
			expect(hit.currentPrice, 'card shows the live Redis price').toBe(live);
			const byLive = await get(`/auctions?minPrice=${live}&maxPrice=${live}`);
			expect(byLive.body.items.find((i: any) => i.id === a!.id)).toBeUndefined();
		} finally {
			await redis.hset(key, orig);
		}
	});

	it('q: title and seller name, case-insensitive, partial', async () => {
		const [t] = await sql<{ id: number; title: string }>("SELECT id, title FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		const word = t!.title.slice(1, 5).toUpperCase();
		const r = await get(`/auctions?q=${encodeURIComponent(word)}&status=active`);
		const [{ n }] = await sql<{ n: number }>(
			"SELECT count(*)::int n FROM auctions a JOIN users u ON u.id=a.seller_id WHERE a.status='active' AND (a.title ILIKE $1 OR u.name ILIKE $1)",
			[`%${word}%`],
		);
		expect(r.body.total).toBe(n);
		expect(r.body.items.map((i: any) => i.id)).toContain(t!.id);
		const [s] = await sql<{ name: string }>("SELECT u.name FROM auctions a JOIN users u ON u.id=a.seller_id WHERE a.status='active' LIMIT 1");
		const rs = await get(`/auctions?q=${encodeURIComponent(s!.name.toLowerCase().slice(0, 3))}`);
		expect(rs.body.items.some((i: any) => i.seller.name === s!.name)).toBe(true);
	});

	it('q: %, _ and \\ are literal; empty or blank q is ignored', async () => {
		const all = (await get('/auctions')).body.total;
		for (const q of ['%', '_', '\\', '%25%25', '\\%']) {
			const r = await get(`/auctions?q=${encodeURIComponent(q)}`);
			expect(r.status, q).toBe(200);
			const lit = await sql<{ n: number }>(
				"SELECT count(*)::int n FROM auctions a JOIN users u ON u.id=a.seller_id WHERE a.status='active' AND (strpos(lower(a.title), $1) > 0 OR strpos(lower(u.name), $1) > 0)",
				[q.toLowerCase()],
			);
			expect(r.body.total, `q=${q}`).toBe(lit[0]!.n);
		}
		for (const q of ['', '%20%20']) expect((await get(`/auctions?q=${q}`)).body.total).toBe(all);
	});

	it('q: hostile input never gives 500 (NUL byte, quote injection, very long, unicode)', async () => {
		for (const q of ['%00', "'; DROP TABLE auctions;--", 'a'.repeat(100), 'é', '%F0%9F%98%80', '%E0%A4%A']) {
			const r = await get(`/auctions?q=${q.includes('%') ? q : encodeURIComponent(q)}`);
			expect(r.status, `q=${q} -> ${JSON.stringify(r.body)}`).toBeLessThan(500);
		}
		expect((await get(`/auctions?q=${'a'.repeat(101)}`)).status).toBe(400);
		const [{ n }] = await sql<{ n: number }>('SELECT count(*)::int n FROM auctions');
		expect(n).toBe(40);
	});
});

describe('T2.1 sorts and pagination', () => {
	const orders: Record<string, string> = {
		newest: 'created_at DESC, id DESC',
		ending_soon: 'ends_at ASC, id ASC',
		price_asc: 'current_price ASC, id ASC',
		price_desc: 'current_price DESC, id DESC',
	};
	for (const [sort, order] of Object.entries(orders)) {
		for (const status of ['active', 'ended', 'unsold']) {
			it(`sort=${sort} status=${status}: right order, pages never repeat or skip`, async () => {
				const expected = (await sql<{ id: number }>(`SELECT id FROM auctions WHERE status=$1 ORDER BY ${order}`, [status])).map((r) => r.id);
				const seen: number[] = [];
				let page = 1;
				for (;;) {
					const r = await get(`/auctions?status=${status}&sort=${sort}&page=${page}`);
					expect(r.status).toBe(200);
					seen.push(...r.body.items.map((i: any) => i.id));
					if (r.body.items.length < 20 || seen.length >= r.body.total) break;
					page++;
				}
				expect(new Set(seen).size).toBe(seen.length);
				expect(seen).toEqual(expected);
			});
		}
	}

	it('ending_soon on ended/unsold is accepted by the API (UI hides it)', async () => {
		expect((await get('/auctions?status=ended&sort=ending_soon')).status).toBe(200);
	});

	it('page past the end is empty with the right total; page 2 is correct', async () => {
		const r = await get('/auctions?status=active&page=2');
		const [{ n }] = await sql<{ n: number }>("SELECT count(*)::int n FROM auctions WHERE status='active'");
		expect(r.body.items).toHaveLength(Math.max(0, n - 20));
		const far = await get('/auctions?page=999');
		expect(far.status).toBe(200);
		expect(far.body.items).toEqual([]);
		expect(far.body.total).toBe(n);
		expect(far.body.page).toBe(999);
	});

	it('invalid page values give 400', async () => {
		for (const p of ['0', '-1', 'abc', '1.5', '', '1e3', '%201', '99999999999999999999']) {
			const r = await get(`/auctions?page=${p}`);
			expect(r.status, `page=${p} -> ${r.status} ${JSON.stringify(r.body)?.slice(0, 120)}`).toBe(400);
		}
	});
});

describe('T2.1 validation', () => {
	it('unknown category, sort and status give 400 validation_error', async () => {
		for (const qs of ['category=cars', 'sort=cheapest', 'status=pending', 'category=WOMEN', 'status=', 'sort=', 'category=']) {
			const r = await get(`/auctions?${qs}`);
			expect(r.status, qs).toBe(400);
			expect(r.body.error).toBe('validation_error');
		}
	});

	it('bad prices give 400', async () => {
		for (const qs of ['minPrice=abc', 'minPrice=-1', 'maxPrice=-5', 'minPrice=1.5', 'maxPrice=1e3', 'minPrice=', 'maxPrice=2147483648', 'minPrice=0x10']) {
			const r = await get(`/auctions?${qs}`);
			expect(r.status, `${qs} -> ${r.status}`).toBe(400);
			expect(r.body.error).toBe('validation_error');
		}
	});

	it('repeated or array-style params never 500', async () => {
		for (const qs of ['category=men&category=women', 'q=a&q=b', 'page=1&page=2', 'status[]=active', 'q[a]=b', 'sort=newest&sort=price_asc', 'minPrice=1&minPrice=2']) {
			const r = await get(`/auctions?${qs}`);
			expect(r.status, qs).toBeLessThan(500);
		}
	});

	it('unknown query params are ignored', async () => {
		expect((await get('/auctions?foo=bar')).status).toBe(200);
	});
});

describe('T2.1 item shape and live data', () => {
	it('every item matches AuctionSummary exactly; image is first image or null; no secrets', async () => {
		for (const status of ['active', 'ended', 'unsold']) {
			const r = await get(`/auctions?status=${status}&sort=price_asc`);
			for (const it of r.body.items) {
				expect(Object.keys(it).sort()).toEqual(SUMMARY_KEYS);
				expect(Object.keys(it.seller).sort()).toEqual(['avatar', 'id', 'name']);
				const img = await sql<{ url: string }>('SELECT url FROM auction_images WHERE auction_id=$1 ORDER BY position LIMIT 1', [it.id]);
				expect(it.image).toBe(img[0]?.url ?? null);
			}
		}
		const text = JSON.stringify((await get('/auctions')).body);
		expect(text).not.toMatch(/password|email|hash|@/i);
	});

	it('list values match Postgres for ended and unsold; currentPrice >= startPrice; bidCount = bids rows', async () => {
		for (const status of ['ended', 'unsold']) {
			const r = await get(`/auctions?status=${status}`);
			for (const it of r.body.items) {
				const [row] = await sql<any>('SELECT start_price, current_price, final_price, (SELECT count(*)::int FROM bids WHERE auction_id=a.id) bc FROM auctions a WHERE id=$1', [it.id]);
				expect(it.bidCount).toBe(row.bc);
				expect(it.startPrice).toBe(row.start_price);
				expect(it.currentPrice, `auction ${it.id} ${status}`).toBe(status === 'ended' && row.final_price !== null ? row.final_price : row.current_price);
			}
		}
	});

	it('Redis hash changes show up in the list for active auctions; a missing hash falls back to Postgres', async () => {
		const [a, b] = await sql<{ id: number }>("SELECT id FROM auctions WHERE status='active' ORDER BY created_at DESC, id DESC LIMIT 2");
		const ka = `auction:${a!.id}`;
		const kb = `auction:${b!.id}`;
		const origA = await redis.hgetall(ka);
		const origB = await redis.hgetall(kb);
		try {
			const ends = Date.now() + 3 * 3600_000;
			await redis.hset(ka, { current_price: '987654', bid_count: '42', ends_at: String(ends) });
			await redis.del(kb);
			const r = await get('/auctions');
			expect(r.status).toBe(200);
			const ia = r.body.items.find((i: any) => i.id === a!.id);
			expect(ia.currentPrice).toBe(987654);
			expect(ia.bidCount).toBe(42);
			expect(ia.endsAt).toBe(new Date(ends).toISOString());
			const ib = r.body.items.find((i: any) => i.id === b!.id);
			const [pg] = await sql<any>('SELECT current_price FROM auctions WHERE id=$1', [b!.id]);
			expect(ib.currentPrice).toBe(pg.current_price);
		} finally {
			await redis.hset(ka, origA);
			await redis.hset(kb, origB);
		}
	});

	it('garbled Redis hash values never cause 500', async () => {
		const [a] = await sql<{ id: number }>("SELECT id FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		const k = `auction:${a!.id}`;
		const orig = await redis.hgetall(k);
		try {
			for (const bad of [{ current_price: 'NaN' }, { ends_at: '' }, { bid_count: '-3' }, { current_price: '1.5' }, { status: 'weird' }]) {
				await redis.hset(k, bad);
				expect((await get('/auctions')).status, JSON.stringify(bad)).toBe(200);
				expect((await get(`/auctions/${a!.id}`)).status, JSON.stringify(bad)).toBe(200);
				await redis.hset(k, orig);
			}
		} finally {
			await redis.del(k);
			await redis.hset(k, orig);
		}
	});

	it('price_asc order follows stored Postgres prices while cards show live values (BUG-6, accepted)', async () => {
		const stored = await sql<{ id: number }>("SELECT id FROM auctions WHERE status='active' ORDER BY current_price ASC, id ASC LIMIT 20");
		const k = `auction:${stored[0]!.id}`;
		const orig = await redis.hgetall(k);
		try {
			await redis.hset(k, 'current_price', '99999999');
			const r = await get('/auctions?sort=price_asc');
			expect(r.body.items.map((i: any) => i.id)).toEqual(stored.map((x) => x.id));
			expect(r.body.items[0].currentPrice).toBe(99999999);
		} finally {
			await redis.hset(k, orig);
		}
	});
});

describe('T2.2 GET /auctions/:id', () => {
	async function pick(status: string, extra = '') {
		return (await sql<any>(`SELECT id FROM auctions WHERE status=$1 ${extra} ORDER BY id LIMIT 1`, [status]))[0].id as number;
	}

	for (const status of ['active', 'ended', 'unsold']) {
		it(`matches AuctionDetail for ${status}`, async () => {
			const id = await pick(status);
			const before = Date.now();
			const r = await get(`/auctions/${id}`);
			expect(r.status).toBe(200);
			const a = r.body.auction;
			expect(Object.keys(a).sort()).toEqual(DETAIL_KEYS);
			expect(Object.keys(a.seller).sort()).toEqual(['auctionsSold', 'avatar', 'id', 'memberSince', 'name']);
			const [row] = await sql<any>(
				`SELECT a.*, s.created_at AS s_created, (SELECT count(*)::int FROM auctions x WHERE x.seller_id=a.seller_id AND x.status='ended') sold,
				 (SELECT count(*)::int FROM bids WHERE auction_id=a.id) bc FROM auctions a JOIN users s ON s.id=a.seller_id WHERE a.id=$1`,
				[id],
			);
			expect(a.seller.memberSince).toBe(new Date(row.s_created).toISOString());
			expect(a.seller.auctionsSold).toBe(row.sold);
			expect(a.bidCount).toBe(row.bc);
			expect(Math.abs(Date.parse(a.serverTime) - before)).toBeLessThan(5000);
			const imgs = await sql<any>('SELECT url, position FROM auction_images WHERE auction_id=$1 ORDER BY position', [id]);
			expect(a.images).toEqual(imgs);
			if (status === 'ended') {
				expect(a.winner).not.toBeNull();
				expect(a.finalPrice).toBe(row.final_price);
				expect(a.winner.id).toBe(row.winner_id);
				expect(Object.keys(a.winner).sort()).toEqual(['avatar', 'id', 'name']);
			} else {
				expect(a.winner).toBeNull();
				expect(a.finalPrice).toBeNull();
			}
			if (status === 'unsold') {
				expect(a.leaderId).toBeNull();
				expect(a.bidCount).toBe(0);
			}
		});
	}

	it('active auction without bids: leaderId is null, never ""; currentPrice = startPrice', async () => {
		const rows = await sql<any>("SELECT id FROM auctions a WHERE status='active' AND NOT EXISTS (SELECT 1 FROM bids WHERE auction_id=a.id) LIMIT 1");
		if (rows.length === 0) return;
		const a = (await get(`/auctions/${rows[0].id}`)).body.auction;
		expect(a.leaderId).toBeNull();
		expect(a.currentPrice).toBe(a.startPrice);
	});

	it('active auction with bids: leaderId is the highest bidder and matches the Redis leader', async () => {
		const rows = await sql<any>("SELECT a.id, (SELECT user_id FROM bids WHERE auction_id=a.id ORDER BY amount DESC, id DESC LIMIT 1) lead FROM auctions a WHERE status='active' AND EXISTS (SELECT 1 FROM bids WHERE auction_id=a.id) LIMIT 5");
		for (const r of rows) {
			const a = (await get(`/auctions/${r.id}`)).body.auction;
			expect(a.leaderId, `auction ${r.id}`).toBe(r.lead);
		}
	});

	it('images are ordered by position even if inserted out of order', async () => {
		const id = await pick('active');
		const [img] = await sql<any>('SELECT url, position FROM auction_images WHERE auction_id=$1 ORDER BY position LIMIT 1', [id]);
		try {
			await sql('INSERT INTO auction_images (auction_id, url, position) VALUES ($1, $2, $3)', [id, '/uploads/zz-test.png', 99]);
			await sql('INSERT INTO auction_images (auction_id, url, position) VALUES ($1, $2, $3)', [id, '/uploads/aa-test.png', -1]).catch(() => undefined);
			const a = (await get(`/auctions/${id}`)).body.auction;
			const pos = a.images.map((i: any) => i.position);
			expect(pos).toEqual([...pos].sort((x: number, y: number) => x - y));
			expect(a.images[a.images.length - 1].url).toBe('/uploads/zz-test.png');
		} finally {
			await sql("DELETE FROM auction_images WHERE url IN ('/uploads/zz-test.png','/uploads/aa-test.png')");
			expect(img).toBeDefined();
		}
	});

	it('live overlay: active picks up Redis, ended ignores it, missing hash does not 500', async () => {
		const aId = await pick('active');
		const eId = await pick('ended');
		const ka = `auction:${aId}`;
		const ke = `auction:${eId}`;
		const origA = await redis.hgetall(ka);
		try {
			const ends = Date.now() + 7200_000;
			await redis.hset(ka, { current_price: '555000', bid_count: '9', leader_id: '3', ends_at: String(ends) });
			const a = (await get(`/auctions/${aId}`)).body.auction;
			expect([a.currentPrice, a.bidCount, a.leaderId, a.endsAt]).toEqual([555000, 9, 3, new Date(ends).toISOString()]);

			const [eRow] = await sql<any>('SELECT final_price, (SELECT count(*)::int FROM bids WHERE auction_id=a.id) bc FROM auctions a WHERE id=$1', [eId]);
			await redis.hset(ke, { current_price: '1', bid_count: '777', leader_id: '9', ends_at: String(Date.now()) });
			const e = (await get(`/auctions/${eId}`)).body.auction;
			expect(e.currentPrice).toBe(eRow.final_price);
			expect(e.bidCount).toBe(eRow.bc);

			await redis.del(ka);
			const missing = await get(`/auctions/${aId}`);
			expect(missing.status).toBe(200);
		} finally {
			await redis.del(ke);
			await redis.hset(ka, origA);
		}
	});

	it('unknown id, 0, abc, negative, float, huge give 404 not_found', async () => {
		for (const id of ['999999', '0', 'abc', '-1', '1.5', '99999999999999999999', '2147483648', '1e2', '%20', '0x1']) {
			const r = await get(`/auctions/${id}`);
			expect(r.status, `id=${id}`).toBe(404);
			expect(r.body.error).toBe('not_found');
		}
	});

	it('leading zeros / whitespace id resolve consistently (007 == 7 or 404, never 500)', async () => {
		const r = await get('/auctions/007');
		expect(r.status).toBeLessThan(500);
	});
});

describe('T2.2 GET /auctions/:id/bids', () => {
	it('newest first, pageSize 20, total = DB count, page 2 correct, past the end empty', async () => {
		const [t] = await sql<any>('SELECT auction_id, count(*)::int n FROM bids GROUP BY auction_id ORDER BY n DESC, auction_id LIMIT 1');
		const id = t.auction_id as number;
		const r = await get(`/auctions/${id}/bids`);
		expect(r.status).toBe(200);
		expect(r.body.total).toBe(t.n);
		expect(r.body.pageSize).toBe(20);
		const exp = await sql<any>('SELECT id, amount FROM bids WHERE auction_id=$1 ORDER BY id DESC', [id]);
		expect(r.body.items.map((b: any) => b.id)).toEqual(exp.slice(0, 20).map((b) => b.id));
		for (const b of r.body.items) {
			expect(Object.keys(b).sort()).toEqual(['amount', 'auctionId', 'createdAt', 'id', 'user']);
			expect(Object.keys(b.user).sort()).toEqual(['avatar', 'id', 'name']);
			expect(b.auctionId).toBe(id);
		}
		const times = r.body.items.map((b: any) => Date.parse(b.createdAt));
		expect(times).toEqual([...times].sort((x: number, y: number) => y - x));
		const p2 = await get(`/auctions/${id}/bids?page=2`);
		expect(p2.body.items.map((b: any) => b.id)).toEqual(exp.slice(20, 40).map((b) => b.id));
		const far = await get(`/auctions/${id}/bids?page=999`);
		expect(far.status).toBe(200);
		expect(far.body).toMatchObject({ items: [], total: t.n });
		expect(JSON.stringify(r.body)).not.toMatch(/email|password/i);
	});

	it('bid history amounts are strictly increasing in time (each bid beats the previous)', async () => {
		const rows = await sql<any>('SELECT auction_id FROM bids GROUP BY auction_id HAVING count(*) > 1 LIMIT 10');
		for (const { auction_id } of rows) {
			const b = (await get(`/auctions/${auction_id}/bids`)).body.items.map((x: any) => x.amount);
			for (let i = 1; i < b.length; i++) expect(b[i - 1], `auction ${auction_id}`).toBeGreaterThan(b[i]);
		}
	});

	it('auction without bids gives empty items and total 0; unknown gives 404; bad page gives 400', async () => {
		const [e] = await sql<any>('SELECT id FROM auctions a WHERE NOT EXISTS (SELECT 1 FROM bids WHERE auction_id=a.id) LIMIT 1');
		const r = await get(`/auctions/${e.id}/bids`);
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ items: [], total: 0, page: 1, pageSize: 20 });
		for (const id of ['999999', '0', 'abc']) expect((await get(`/auctions/${id}/bids`)).status).toBe(404);
		for (const p of ['0', '-1', 'abc']) expect((await get(`/auctions/${e.id}/bids?page=${p}`)).status).toBe(400);
	});

	it('displayed currentPrice of an ended auction equals its highest bid', async () => {
		const ended = await sql<any>("SELECT id, final_price, (SELECT max(amount) FROM bids WHERE auction_id=a.id) mx FROM auctions a WHERE status='ended'");
		for (const e of ended) {
			const d = (await get(`/auctions/${e.id}`)).body.auction;
			expect(d.finalPrice, `auction ${e.id}`).toBe(e.mx);
			const l = (await get(`/auctions?status=ended&sort=price_asc&page=1`)).body.items.concat((await get('/auctions?status=ended&sort=price_asc&page=1')).body.items).find((i: any) => i.id === e.id);
			if (l) expect(l.currentPrice, `list vs detail for ${e.id}`).toBe(d.currentPrice);
		}
	});
});

describe('T2.2 read endpoints do not write', () => {
	it('row counts and Redis keys are unchanged after a run of reads', async () => {
		const snap = async () => ({
			rows: await sql('SELECT (SELECT count(*) FROM users) u, (SELECT count(*) FROM auctions) a, (SELECT count(*) FROM bids) b, (SELECT count(*) FROM auction_images) i, (SELECT count(*) FROM notifications) n'),
			keys: (await redis.keys('*')).sort(),
			hashes: await Promise.all((await redis.keys('auction:*')).sort().map((k) => redis.hgetall(k))),
		});
		const before = await snap();
		for (const p of ['/auctions', '/auctions?status=ended', '/auctions/1', '/auctions/1/bids', '/auctions/999999', '/auctions?q=a&sort=price_desc']) await get(p);
		expect(await snap()).toEqual(before);
	});
});
