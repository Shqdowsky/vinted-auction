// B4.5: the whole bid path against REAL Postgres, Redis and Socket.IO (DATABASE_URL_TEST / REDIS_URL_TEST only).
// Auctions and users are created here (directly in the test database and Redis) and removed afterwards.
// To get near-end auctions the test sets `ends_at` in the Redis hash and the row itself, relative to Redis TIME.
import { createServer } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { BidNewPayload, BidOutbidPayload, NotificationNewPayload } from '@auction/shared';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { createPool } from '../../config/pg';
import { createRedis } from '../../config/redis';
import { createPgNotificationRepo } from '../../notifications/pgRepo';
import { createNotificationPusher } from '../../notifications/services/notifications.service';
import { auctionKey } from '../../redis/keys';
import { createAuctionLookup } from '../../redis/live/auctionLookup';
import { createLiveServer } from '../../socket';
import type { LiveServer } from '../../socket';
import { createPgBidStore } from '../pgBidStore';
import { createRedisBidRateLimiter } from '../../redis/bids/rateLimiter';
import { createRedisBidScripts } from '../../redis/bids/bidScripts';
import { createBidsRouter } from '../routes/bids.routes';
import { loadTestConfig, redisReachable } from './testEnv';
import type { BidScripts, BidStore } from '../types';

const config = loadTestConfig('bidding integration tests');
const hasRedis = config ? await redisReachable(config) : false;
if (config && !hasRedis) console.warn('SKIPPING the bidding integration tests: Redis is not reachable.');

const SECRET = 'bidding-it-secret';
const USER_COUNT = 60;

describe.skipIf(!config || !hasRedis)('bidding against real Postgres, Redis and Socket.IO', () => {
	let pool: Pool;
	let redis: Redis;
	let scripts: BidScripts;
	let live: LiveServer;
	let liveHttp: HttpServer;
	let liveUrl = '';
	const servers: HttpServer[] = [];
	let sellerId = 0;
	let users: number[] = [];
	const auctionIds: number[] = [];
	const sockets: Socket[] = [];

	/** Lets a test make the real store fail (or misbehave) for chosen calls. */
	const hooks: { beforeRecord?: (input: { auctionId: number; userId: number; amount: number }, call: number) => Promise<void> } = {};
	let recordCalls = 0;

	async function listen(limit: number): Promise<string> {
		const realStore = createPgBidStore(pool);
		const store: BidStore = {
			auctionExists: (id) => realStore.auctionExists(id),
			async record(input) {
				recordCalls++;
				await hooks.beforeRecord?.(input, recordCalls);
				return realStore.record(input);
			},
		};
		const app = createApp({
			corsOrigin: 'http://localhost:5173',
			uploadsDir: '.',
			health: async () => ({ postgres: true, redis: true }),
			routes: [
				[
					'/auctions',
					createBidsRouter({
						jwtSecret: SECRET,
						scripts,
						limiter: createRedisBidRateLimiter(redis, { limit, windowSeconds: 60 }),
						store,
						events: live.events,
						notifier: createNotificationPusher({ repo: createPgNotificationRepo(pool), events: live.events }),
					}),
				],
			],
		});
		const server = createServer(app);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		servers.push(server);
		return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	}

	let openUrl = ''; // effectively no rate limit (the concurrency suites use up to 50 users, not 6 hits each)
	let limitedUrl = ''; // the real limit: 6 per 60 s

	beforeAll(async () => {
		pool = createPool(config!);
		redis = createRedis(config!);
		scripts = createRedisBidScripts(redis);
		liveHttp = createServer((_req, res) => res.end('ok'));
		live = createLiveServer(liveHttp, {
			corsOrigin: 'http://localhost:5173',
			jwtSecret: SECRET,
			auctions: createAuctionLookup(redis, pool),
		});
		await new Promise<void>((resolve) => liveHttp.listen(0, '127.0.0.1', resolve));
		liveUrl = `http://127.0.0.1:${(liveHttp.address() as AddressInfo).port}`;
		openUrl = await listen(10_000);
		limitedUrl = await listen(6);

		const stamp = Date.now();
		const inserted = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash)
			SELECT 'Bidder ' || g, 'bidding-it-' || $1::text || '-' || g || '@example.test', 'x' FROM generate_series(0, $2::int) g
			RETURNING id`,
			[stamp, USER_COUNT],
		);
		const ids = inserted.rows.map((r) => r.id).sort((a, b) => a - b);
		sellerId = ids[0]!;
		users = ids.slice(1);
	});

	afterEach(async () => {
		hooks.beforeRecord = undefined;
		recordCalls = 0;
		for (const s of sockets.splice(0)) s.disconnect();
		// 2000000000 is the id used for the deleted-user test; it hits the limiter too.
		await redis.del(...users.map((u) => `ratelimit:bid:${u}`), `ratelimit:bid:${sellerId}`, 'ratelimit:bid:2000000000');
	});

	afterAll(async () => {
		if (auctionIds.length) await redis.del(...auctionIds.map(auctionKey));
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [sellerId]); // bids cascade
		await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [[sellerId, ...users]]);
		await live.close();
		await Promise.all(servers.map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
		await pool.end();
		await redis.quit();
	});

	// ---------- helpers ----------

	async function redisNow(): Promise<number> {
		const [s, us] = await redis.time();
		return Number(s) * 1000 + Math.floor(Number(us) / 1000);
	}

	async function makeAuction(opts: { startPrice?: number; minIncrement?: number; endsInMs?: number; hash?: boolean; status?: string } = {}) {
		const { startPrice = 1000, minIncrement = 50, endsInMs = 3_600_000, hash = true, status = 'active' } = opts;
		const endsAtMs = (await redisNow()) + endsInMs;
		const res = await pool.query<{ id: number }>(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			VALUES ($1, 'Bidding IT lot', 'men', $2, $3, $2, to_timestamp($4::double precision / 1000)) RETURNING id`,
			[sellerId, startPrice, minIncrement, endsAtMs],
		);
		const id = res.rows[0]!.id;
		auctionIds.push(id);
		if (hash) {
			await redis.hset(auctionKey(id), {
				current_price: startPrice,
				leader_id: '',
				bid_count: 0,
				ends_at: endsAtMs,
				status,
				seller_id: sellerId,
				start_price: startPrice,
				min_increment: minIncrement,
			});
		}
		return { id, endsAtMs };
	}

	const bid = (base: string, auctionId: number | string, userId: number, amount: unknown) =>
		request(base).post(`/auctions/${auctionId}/bids`).set('Authorization', `Bearer ${signToken(userId, SECRET)}`).send({ amount });

	const hash = (id: number) => redis.hgetall(auctionKey(id));
	const rows = async (id: number) =>
		(await pool.query<{ n: number; max: number | null }>('SELECT count(*)::int AS n, max(amount) AS max FROM bids WHERE auction_id = $1', [id])).rows[0]!;
	const auctionRow = async (id: number) =>
		(await pool.query<{ current_price: number; ends_at: Date }>('SELECT current_price, ends_at FROM auctions WHERE id = $1', [id])).rows[0]!;

	function client(token?: string): Promise<Socket> {
		return new Promise((resolve, reject) => {
			const s = connect(liveUrl, { auth: token ? { token } : {}, reconnection: false, forceNew: true, transports: ['websocket'] });
			sockets.push(s);
			s.once('connect', () => resolve(s));
			s.once('connect_error', reject);
		});
	}
	const join = (s: Socket, auctionId: number) => s.timeout(2000).emitWithAck('auction:join', { auctionId });
	const nextEvent = <T>(s: Socket, event: string, ms = 2000): Promise<T> =>
		new Promise((resolve, reject) => {
			const t = setTimeout(() => reject(new Error(`no ${event} within ${ms} ms`)), ms);
			s.once(event, (p: T) => {
				clearTimeout(t);
				resolve(p);
			});
		});
	const quiet = (s: Socket, event: string, ms = 250): Promise<boolean> =>
		new Promise((resolve) => {
			const t = setTimeout(() => resolve(true), ms);
			s.once(event, () => {
				clearTimeout(t);
				resolve(false);
			});
		});

	// ---------- concurrency ----------

	describe('concurrency', () => {
		it('50 parallel bids with the same amount from distinct users give exactly one 201', async () => {
			const { id } = await makeAuction({ startPrice: 1000 });
			const res = await Promise.all(users.slice(0, 50).map((u) => bid(openUrl, id, u, 1000)));
			const created = res.filter((r) => r.status === 201);
			expect(created).toHaveLength(1);
			expect(res.filter((r) => r.status === 400).every((r) => r.body.error === 'bid_too_low')).toBe(true);
			expect(res.filter((r) => r.status === 400)).toHaveLength(49);
			expect(await hash(id)).toMatchObject({ current_price: '1000', bid_count: '1', leader_id: String(created[0]!.body.bid.user.id) });
			expect((await rows(id)).n).toBe(1);
			expect((await auctionRow(id)).current_price).toBe(1000);
		});

		it('50 parallel bids with increasing amounts: price = highest accepted, Redis count = rows = 201s, Postgres = Redis', async () => {
			const { id } = await makeAuction({ startPrice: 1000, minIncrement: 50 });
			const sent = users.slice(0, 50).map((u, i) => ({ u, amount: 1000 + i * 100 }));
			const res = await Promise.all(sent.map(({ u, amount }) => bid(openUrl, id, u, amount)));
			const created = res.filter((r) => r.status === 201);
			const others = res.filter((r) => r.status !== 201);
			expect(created.length).toBeGreaterThanOrEqual(1);
			expect(others.every((r) => r.status === 400 && r.body.error === 'bid_too_low')).toBe(true);

			const highestAccepted = Math.max(...created.map((r) => r.body.bid.amount as number));
			expect(highestAccepted).toBe(1000 + 49 * 100); // the biggest bid can never lose: its amount clears any price below it
			const redisHash = await hash(id);
			const dbRows = await rows(id);
			expect(Number(redisHash.current_price)).toBe(highestAccepted);
			expect(Number(redisHash.bid_count)).toBe(created.length);
			expect(dbRows.n).toBe(created.length);
			expect(dbRows.max).toBe(highestAccepted);
			expect((await auctionRow(id)).current_price).toBe(Number(redisHash.current_price));
			// every accepted bid saw a strictly growing count: no two bids were given the same slot
			const counts = created.map((r) => r.body.auction.bidCount as number).sort((a, b) => a - b);
			expect(counts).toEqual(Array.from({ length: created.length }, (_, i) => i + 1));
		});

		it('one user hammering one auction with 20 parallel bids gets one 201, the rest already_leading or too_low', async () => {
			const { id } = await makeAuction();
			const res = await Promise.all(Array.from({ length: 20 }, (_, i) => bid(openUrl, id, users[0]!, 1000 + i * 100)));
			expect(res.filter((r) => r.status === 201)).toHaveLength(1);
			for (const r of res.filter((x) => x.status !== 201)) expect(['already_leading', 'bid_too_low']).toContain(r.body.error);
			expect((await rows(id)).n).toBe(1);
		});
	});

	// ---------- the rules, over HTTP ----------

	describe('refusals', () => {
		it('too low, own auction, already leading, ended: the documented status and code, and nothing is written', async () => {
			const { id } = await makeAuction({ startPrice: 1000, minIncrement: 100 });
			const low = await bid(openUrl, id, users[0]!, 999);
			expect(low.status).toBe(400);
			expect(low.body).toMatchObject({ error: 'bid_too_low', details: { minAmount: 1000 } });
			const own = await bid(openUrl, id, sellerId, 5000);
			expect([own.status, own.body.error]).toEqual([403, 'own_auction']);
			expect((await bid(openUrl, id, users[0]!, 1000)).status).toBe(201);
			const again = await bid(openUrl, id, users[0]!, 5000);
			expect([again.status, again.body.error]).toEqual([409, 'already_leading']);
			const second = await bid(openUrl, id, users[1]!, 1099);
			expect(second.body).toMatchObject({ error: 'bid_too_low', details: { minAmount: 1100 } });
			expect((await rows(id)).n).toBe(1);
		});

		it('an ended status in Redis, and Redis time past ends_at, are both 409 auction_ended', async () => {
			const ended = await makeAuction({ status: 'ended' });
			expect((await bid(openUrl, ended.id, users[0]!, 5000)).body.error).toBe('auction_ended');
			const over = await makeAuction({ endsInMs: -1000 });
			const res = await bid(openUrl, over.id, users[0]!, 5000);
			expect([res.status, res.body.error]).toEqual([409, 'auction_ended']);
			expect((await rows(over.id)).n).toBe(0);
		});

		it('no hash: an existing auction is 409 auction_ended, an unknown one is 404 not_found', async () => {
			const { id } = await makeAuction({ hash: false });
			const gone = await bid(openUrl, id, users[0]!, 5000);
			expect([gone.status, gone.body.error]).toEqual([409, 'auction_ended']);
			const unknown = await bid(openUrl, 2_000_000_000, users[0]!, 5000);
			expect([unknown.status, unknown.body.error]).toEqual([404, 'not_found']);
		});

		it('a token of a deleted user is 401 and Redis is put back exactly as it was', async () => {
			const { id } = await makeAuction();
			const before = await hash(id);
			const res = await bid(openUrl, id, 2_000_000_000, 1000);
			expect([res.status, res.body.error]).toEqual([401, 'unauthorized']);
			expect(await hash(id)).toEqual(before);
			expect((await rows(id)).n).toBe(0);
		});
	});

	// ---------- rate limit ----------

	describe('rate limit (6 per 60 s)', () => {
		it('the 7th request is 429 with retryAfterSeconds and the key has a TTL; Lua is not run for it', async () => {
			const lots = await Promise.all(Array.from({ length: 7 }, () => makeAuction()));
			const user = users[0]!;
			for (const lot of lots.slice(0, 6)) expect((await bid(limitedUrl, lot.id, user, 1000)).status).toBe(201);
			const seventh = await bid(limitedUrl, lots[6]!.id, user, 1000);
			expect(seventh.status).toBe(429);
			expect(seventh.body.error).toBe('rate_limited');
			expect(seventh.body.details.retryAfterSeconds).toBeGreaterThanOrEqual(1);
			expect(seventh.body.details.retryAfterSeconds).toBeLessThanOrEqual(60);
			const ttl = await redis.ttl(`ratelimit:bid:${user}`);
			expect(ttl).toBeGreaterThan(0);
			expect(ttl).toBeLessThanOrEqual(60);
			expect(await hash(lots[6]!.id)).toMatchObject({ bid_count: '0', leader_id: '' });
			expect((await rows(lots[6]!.id)).n).toBe(0);
		});

		it('refused bids (bid_too_low) use up hits too, but malformed bodies and bad ids do not', async () => {
			const { id } = await makeAuction({ startPrice: 1000 });
			const user = users[1]!;
			for (let i = 0; i < 10; i++) {
				expect((await bid(limitedUrl, id, user, 'x')).status).toBe(400); // malformed: before the limiter
				expect((await bid(limitedUrl, 'abc', user, 1000)).status).toBe(404); // bad id: before the limiter
			}
			expect(await redis.get(`ratelimit:bid:${user}`)).toBeNull();
			for (let i = 0; i < 6; i++) expect((await bid(limitedUrl, id, user, 1)).body.error).toBe('bid_too_low');
			expect((await bid(limitedUrl, id, user, 1000)).status).toBe(429);
		});

		it('is per user: another user is not affected', async () => {
			const { id } = await makeAuction();
			for (let i = 0; i < 6; i++) await bid(limitedUrl, id, users[2]!, 1);
			expect((await bid(limitedUrl, id, users[2]!, 1000)).status).toBe(429);
			expect((await bid(limitedUrl, id, users[3]!, 1000)).status).toBe(201);
		});

		it('a key without a TTL is repaired instead of blocking the user for good', async () => {
			const { id } = await makeAuction();
			const user = users[4]!;
			await redis.set(`ratelimit:bid:${user}`, '2'); // no expiry, as left by a crash between INCR and EXPIRE elsewhere
			expect((await bid(limitedUrl, id, user, 1000)).status).toBe(201);
			expect(await redis.ttl(`ratelimit:bid:${user}`)).toBeGreaterThan(0);
		});
	});

	// ---------- anti-sniping ----------

	describe('anti-sniping', () => {
		it('more than 120 s left: no extension, endsAt unchanged in the response, Redis and Postgres', async () => {
			const { id, endsAtMs } = await makeAuction({ endsInMs: 600_000 });
			const res = await bid(openUrl, id, users[0]!, 1000);
			expect(res.status).toBe(201);
			expect(res.body.extended).toBe(false);
			expect(Date.parse(res.body.auction.endsAt)).toBe(endsAtMs);
			expect(Number((await hash(id)).ends_at)).toBe(endsAtMs);
			expect((await auctionRow(id)).ends_at.getTime()).toBe(endsAtMs);
		});

		it('120 s or less left: extended by exactly 120 s everywhere', async () => {
			const { id, endsAtMs } = await makeAuction({ endsInMs: 100_000 });
			const res = await bid(openUrl, id, users[0]!, 1000);
			expect(res.status).toBe(201);
			expect(res.body.extended).toBe(true);
			expect(Date.parse(res.body.auction.endsAt)).toBe(endsAtMs + 120_000);
			expect(Number((await hash(id)).ends_at)).toBe(endsAtMs + 120_000);
			expect((await auctionRow(id)).ends_at.getTime()).toBe(endsAtMs + 120_000);
		});

		it('the extended endsAt rides in bid:new (authoritative for the client countdown)', async () => {
			const { id, endsAtMs } = await makeAuction({ endsInMs: 30_000 });
			const watcher = await client();
			await join(watcher, id);
			const got = nextEvent<BidNewPayload>(watcher, 'bid:new');
			await bid(openUrl, id, users[0]!, 1000);
			expect(Date.parse((await got).endsAt)).toBe(endsAtMs + 120_000);
		});
	});

	// ---------- CEO decision 2: Postgres fails after Lua succeeded ----------

	describe('Postgres failure after Lua (decision 2)', () => {
		it('one failed insert is retried and the bid succeeds normally', async () => {
			const { id } = await makeAuction();
			hooks.beforeRecord = async (_input, call) => {
				if (call === 1) throw new Error('connection reset');
			};
			vi.spyOn(console, 'warn').mockImplementation(() => undefined);
			const res = await bid(openUrl, id, users[0]!, 1000);
			expect(res.status).toBe(201);
			expect(recordCalls).toBe(2);
			expect((await rows(id)).n).toBe(1);
			expect(await hash(id)).toMatchObject({ bid_count: '1', leader_id: String(users[0]) });
			vi.restoreAllMocks();
		});

		it('two failures with no competing bid: 500 internal_error, Redis restored (extension included), no row, no event', async () => {
			const { id, endsAtMs } = await makeAuction({ endsInMs: 60_000 }); // the bid would extend: the revert must undo that too
			const before = await hash(id);
			const watcher = await client();
			await join(watcher, id);
			const stray = quiet(watcher, 'bid:new');
			hooks.beforeRecord = async () => {
				throw new Error('disk full');
			};
			vi.spyOn(console, 'warn').mockImplementation(() => undefined);
			vi.spyOn(console, 'error').mockImplementation(() => undefined);
			const res = await bid(openUrl, id, users[0]!, 1000);
			expect(res.status).toBe(500);
			expect(res.body).toEqual({ error: 'internal_error', message: 'Something went wrong' });
			expect(JSON.stringify(res.body)).not.toMatch(/disk full|at .*\.ts/);
			expect(await hash(id)).toEqual(before);
			expect(Number((await hash(id)).ends_at)).toBe(endsAtMs);
			expect((await rows(id)).n).toBe(0);
			expect(await stray).toBe(true);
			vi.restoreAllMocks();
		});

		it('two failures while somebody else bid in between: Redis keeps THEIR values, the failed bid is not reverted over them', async () => {
			const { id } = await makeAuction();
			hooks.beforeRecord = async (input, call) => {
				if (call === 1) await scripts.placeBid(input.auctionId, users[5]!, 5000); // a competitor's Lua call lands first
				throw new Error('disk full');
			};
			vi.spyOn(console, 'warn').mockImplementation(() => undefined);
			vi.spyOn(console, 'error').mockImplementation(() => undefined);
			const res = await bid(openUrl, id, users[0]!, 1000);
			expect(res.status).toBe(500);
			expect(await hash(id)).toMatchObject({ current_price: '5000', leader_id: String(users[5]), bid_count: '2' });
			expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('not reverting'));
			vi.restoreAllMocks();
		});
	});

	// ---------- socket events ----------

	describe('Socket.IO events', () => {
		it('bid:new goes to the auction room, bid:outbid only to the previous leader, both after the commit', async () => {
			const { id } = await makeAuction({ startPrice: 1000, minIncrement: 100 });
			const [a, b] = [users[0]!, users[1]!];
			const watcher = await client();
			const anon = await client();
			const sockA = await client(signToken(a, SECRET)); // not in the auction room: only the private room
			const sockB = await client(signToken(b, SECRET));
			await join(watcher, id);
			await join(anon, id);

			const first = nextEvent<BidNewPayload>(watcher, 'bid:new');
			const outbidNobody = quiet(sockA, 'bid:outbid');
			await bid(openUrl, id, a, 1000);
			expect((await first).bidCount).toBe(1);
			expect(await outbidNobody).toBe(true); // the first bid outbids nobody

			const newOnWatcher = nextEvent<BidNewPayload>(watcher, 'bid:new');
			const newOnAnon = nextEvent<BidNewPayload>(anon, 'bid:new');
			const outbidA = nextEvent<BidOutbidPayload>(sockA, 'bid:outbid');
			const outbidBsilent = quiet(sockB, 'bid:outbid');
			const outbidWatcherSilent = quiet(watcher, 'bid:outbid');
			const res = await bid(openUrl, id, b, 1100);

			const newBid = await newOnWatcher;
			expect(newBid).toEqual({
				auctionId: id,
				amount: 1100,
				bidder: { id: b, name: `Bidder ${users.indexOf(b) + 1}`, avatar: null },
				bidCount: 2,
				endsAt: res.body.auction.endsAt,
			});
			expect(await newOnAnon).toEqual(newBid);
			expect(await outbidA).toEqual({ auctionId: id, title: 'Bidding IT lot', amount: 1100, bidder: newBid.bidder });
			expect(await outbidBsilent).toBe(true);
			expect(await outbidWatcherSilent).toBe(true);
			// emitted after the commit: by the time the event is out, the bid is readable in Postgres
			expect((await rows(id)).max).toBe(1100);
		});

		it('the previous leader also gets notification:new for a saved outbid row, nobody else does', async () => {
			const { id } = await makeAuction({ startPrice: 1000, minIncrement: 100 });
			const [a, b] = [users[6]!, users[7]!];
			const sockA = await client(signToken(a, SECRET));
			const sockB = await client(signToken(b, SECRET));
			const nobody = quiet(sockA, 'notification:new');
			await bid(openUrl, id, a, 1000);
			expect(await nobody).toBe(true);

			const got = nextEvent<NotificationNewPayload>(sockA, 'notification:new');
			const bSilent = quiet(sockB, 'notification:new');
			await bid(openUrl, id, b, 1100);
			const { notification, unreadCount } = await got;
			expect(notification).toMatchObject({ type: 'outbid', auctionId: id, read: false, auction: { id, title: 'Bidding IT lot', image: null } });
			expect(unreadCount).toBeGreaterThanOrEqual(1);
			expect(await bSilent).toBe(true);
			const saved = await pool.query('SELECT user_id, type FROM notifications WHERE auction_id = $1', [id]);
			expect(saved.rows).toEqual([{ user_id: a, type: 'outbid' }]);
		});

		it('refused bids and failed bids emit nothing', async () => {
			const { id } = await makeAuction({ startPrice: 1000 });
			const watcher = await client();
			await join(watcher, id);
			const silent = quiet(watcher, 'bid:new', 400);
			await bid(openUrl, id, users[0]!, 1); // too low
			await bid(openUrl, id, sellerId, 1000); // own auction
			expect(await silent).toBe(true);
		});

		it('joins work through the real lookup: a live auction, a hash-less stored one, and an unknown one', async () => {
			const live1 = await makeAuction();
			const stored = await makeAuction({ hash: false });
			const s = await client();
			expect(await join(s, live1.id)).toMatchObject({ ok: true });
			expect(await join(s, stored.id)).toMatchObject({ ok: true });
			expect(await join(s, 2_000_000_000)).toEqual({ ok: false, error: 'not_found' });
		});

		it('a bad token cannot connect at all', async () => {
			await expect(client('not-a-token')).rejects.toThrow('unauthorized');
		});
	});
});
