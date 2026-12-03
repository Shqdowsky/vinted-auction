// The whole ending path against REAL Postgres, Redis, BullMQ and Socket.IO (DATABASE_URL_TEST / REDIS_URL_TEST only).
// Each run uses its own queue name, so no other process (a dev server, an earlier run) can consume its jobs.
// Short auctions are made by writing `ends_at` relative to Redis TIME into the test database and Redis.
import { createServer } from 'node:http';
import type { Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AuctionEndedPayload, NotificationNewPayload } from '@auction/shared';
import { Queue, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import request from 'supertest';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { createPgBidStore } from '../../bids/pgBidStore';
import { createBidsRouter } from '../../bids/routes/bids.routes';
import { loadTestConfig, redisReachable } from '../../bids/tests/testEnv';
import type { BidStore } from '../../bids/types';
import { createPool } from '../../config/pg';
import { createRedis } from '../../config/redis';
import { createPgNotificationRepo } from '../../notifications/pgRepo';
import { createNotificationsRouter } from '../../notifications/routes/notifications.routes';
import { createNotificationPusher } from '../../notifications/services/notifications.service';
import { createBullEndJobs } from '../../redis/auctions/endJobs';
import { createRedisBidRateLimiter } from '../../redis/bids/rateLimiter';
import { createRedisBidScripts } from '../../redis/bids/bidScripts';
import { createRedisEndClock } from '../../redis/ending/endClock';
import { createEndWorker } from '../../redis/ending/endWorker';
import type { EndWorker } from '../../redis/ending/endWorker';
import { createRedisLiveHashes } from '../../redis/ending/liveHashes';
import { auctionKey, endJobId } from '../../redis/keys';
import { createAuctionLookup } from '../../redis/live/auctionLookup';
import { createLiveServer } from '../../socket';
import type { LiveServer } from '../../socket';
import { createPgEndingStore } from '../pgStore';
import { createAuctionEnder } from '../services/endAuction.service';
import { createReconciliation } from '../services/reconcile.service';
import type { AuctionEnder, EndJobs, LiveHashes } from '../types';

const config = loadTestConfig('ending integration tests');
const hasRedis = config ? await redisReachable(config) : false;
if (config && !hasRedis) console.warn('SKIPPING the ending integration tests: Redis is not reachable.');

const SECRET = 'ending-it-secret';

describe.skipIf(!config || !hasRedis)('ending auctions against real Postgres, Redis, BullMQ and Socket.IO', { timeout: 20_000 }, () => {
	const queueName = `auction-end-it-${Date.now()}`;
	let pool: Pool;
	let redis: Redis;
	let workerRedis: Redis;
	let queue: Queue;
	let jobs: EndJobs;
	let hashes: LiveHashes;
	let ender: AuctionEnder;
	let worker: EndWorker;
	let live: LiveServer;
	let liveHttp: HttpServer;
	let apiHttp: HttpServer;
	let liveUrl = '';
	let apiUrl = '';
	let users: number[] = [];
	let seller = 0;
	let ann = 0;
	let bob = 0;
	const auctionIds: number[] = [];
	const sockets: Socket[] = [];
	const hooks: { beforeRecord?: (auctionId: number) => Promise<void>; beforeEnd?: (auctionId: number) => Promise<void> } = {};

	beforeAll(async () => {
		pool = createPool(config!);
		redis = createRedis(config!);
		workerRedis = createRedis(config!);
		queue = new Queue(queueName, { connection: redis });
		jobs = createBullEndJobs(queue);
		hashes = createRedisLiveHashes(redis);

		liveHttp = createServer((_req, res) => res.end('ok'));
		live = createLiveServer(liveHttp, { corsOrigin: 'http://localhost:5173', jwtSecret: SECRET, auctions: createAuctionLookup(redis, pool) });
		await new Promise<void>((resolve) => liveHttp.listen(0, '127.0.0.1', resolve));
		liveUrl = `http://127.0.0.1:${(liveHttp.address() as AddressInfo).port}`;

		const repo = createPgNotificationRepo(pool);
		const notifier = createNotificationPusher({ repo, events: live.events });
		const realBids = createPgBidStore(pool);
		const bidStore: BidStore = {
			auctionExists: (id) => realBids.auctionExists(id),
			async record(input) {
				await hooks.beforeRecord?.(input.auctionId);
				return realBids.record(input);
			},
		};
		apiHttp = createServer(
			createApp({
				corsOrigin: 'http://localhost:5173',
				uploadsDir: '.',
				health: async () => ({ postgres: true, redis: true }),
				routes: [
					[
						'/auctions',
						createBidsRouter({
							jwtSecret: SECRET,
							scripts: createRedisBidScripts(redis),
							limiter: createRedisBidRateLimiter(redis, { limit: 1000, windowSeconds: 60 }),
							store: bidStore,
							events: live.events,
							notifier,
						}),
					],
					['/notifications', createNotificationsRouter({ repo, jwtSecret: SECRET })],
				],
			}),
		);
		await new Promise<void>((resolve) => apiHttp.listen(0, '127.0.0.1', resolve));
		apiUrl = `http://127.0.0.1:${(apiHttp.address() as AddressInfo).port}`;

		ender = createAuctionEnder({
			store: createPgEndingStore(pool),
			clock: createRedisEndClock(redis),
			hashes,
			events: live.events,
			notifier,
		});
		worker = createEndWorker({
			connection: workerRedis,
			queueName,
			ender: {
				async end(id) {
					await hooks.beforeEnd?.(id);
					return ender.end(id);
				},
			},
		});
		worker.start();

		const inserted = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash)
			SELECT (ARRAY['Seller', 'Ann', 'Bob'])[g], 'ending-flow-' || $1::text || '-' || g || '@example.test', 'x'
			FROM generate_series(1, 3) g ORDER BY g RETURNING id`,
			[Date.now()],
		);
		users = inserted.rows.map((r) => r.id);
		[seller, ann, bob] = users as [number, number, number];
	});

	afterEach(async () => {
		hooks.beforeRecord = undefined;
		hooks.beforeEnd = undefined;
		for (const s of sockets.splice(0)) s.disconnect();
		await redis.del(...users.map((u) => `ratelimit:bid:${u}`));
		vi.restoreAllMocks();
	});

	afterAll(async () => {
		await worker.close();
		await queue.obliterate({ force: true });
		await queue.close();
		if (auctionIds.length) await redis.del(...auctionIds.map(auctionKey));
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [seller]);
		await pool.query('DELETE FROM users WHERE id = ANY($1::int[])', [users]);
		await live.close();
		await new Promise<void>((resolve) => apiHttp.close(() => resolve()));
		await pool.end();
		await redis.quit();
		await workerRedis.quit();
	});

	// ---------- helpers ----------

	async function redisNow(): Promise<number> {
		const [s, us] = await redis.time();
		return Number(s) * 1000 + Math.floor(Number(us) / 1000);
	}
	const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

	/** `job: true` schedules the end job exactly as creation does: delayed to `endsAt`. */
	async function makeAuction(opts: { endsInMs?: number; hash?: boolean; job?: boolean } = {}) {
		const { endsInMs = 3_600_000, hash = true, job = true } = opts;
		const endsAtMs = (await redisNow()) + endsInMs;
		const res = await pool.query<{ id: number }>(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			VALUES ($1, 'Ending flow lot', 'men', 1000, 100, 1000, to_timestamp($2::double precision / 1000)) RETURNING id`,
			[seller, endsAtMs],
		);
		const id = res.rows[0]!.id;
		auctionIds.push(id);
		if (hash) {
			await redis.hset(auctionKey(id), {
				current_price: 1000,
				leader_id: '',
				bid_count: 0,
				ends_at: endsAtMs,
				status: 'active',
				seller_id: seller,
				start_price: 1000,
				min_increment: 100,
			});
		}
		if (job) await jobs.schedule(id, Math.max(0, endsInMs));
		return { id, endsAtMs };
	}

	const bid = (auctionId: number, userId: number, amount: number) =>
		request(apiUrl).post(`/auctions/${auctionId}/bids`).set('Authorization', `Bearer ${signToken(userId, SECRET)}`).send({ amount });
	const row = async (id: number) =>
		(await pool.query<{ status: string; winner_id: number | null; final_price: number | null }>(
			'SELECT status, winner_id, final_price FROM auctions WHERE id = $1',
			[id],
		)).rows[0]!;
	const noteTypes = async (id: number) =>
		(await pool.query<{ type: string }>('SELECT type FROM notifications WHERE auction_id = $1 ORDER BY id', [id])).rows.map((r) => r.type);
	const bidCount = async (id: number) =>
		(await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM bids WHERE auction_id = $1', [id])).rows[0]!.n;

	function client(userId?: number): Promise<Socket> {
		return new Promise((resolve, reject) => {
			const auth = userId ? { token: signToken(userId, SECRET) } : {};
			const s = connect(liveUrl, { auth, reconnection: false, forceNew: true, transports: ['websocket'] });
			sockets.push(s);
			s.once('connect', () => resolve(s));
			s.once('connect_error', reject);
		});
	}
	async function watch(auctionId: number): Promise<Socket> {
		const s = await client();
		await s.timeout(2000).emitWithAck('auction:join', { auctionId });
		return s;
	}
	function collect<T>(s: Socket, event: string): T[] {
		const seen: T[] = [];
		s.on(event, (p: T) => seen.push(p));
		return seen;
	}
	async function until(check: () => boolean | Promise<boolean>, ms = 8000): Promise<void> {
		const end = Date.now() + ms;
		while (!(await check())) {
			if (Date.now() > end) throw new Error(`condition not met within ${ms} ms`);
			await sleep(50);
		}
	}
	const closed = (id: number) => until(async () => (await row(id)).status !== 'active');

	// ---------- B5.1 ----------

	it('a bid, then the end: winner, notifications, hash gone, events to the room and to each recipient', async () => {
		const { id, endsAtMs } = await makeAuction({ endsInMs: 150_000, job: false });
		const watcher = await watch(id);
		const sellerSocket = await client(seller);
		const annSocket = await client(ann);
		const ended = collect<AuctionEndedPayload>(watcher, 'auction:ended');
		const toSeller = collect<NotificationNewPayload>(sellerSocket, 'notification:new');
		const toAnn = collect<NotificationNewPayload>(annSocket, 'notification:new');
		expect((await bid(id, ann, 1000)).status).toBe(201);
		expect(Number(await redis.hget(auctionKey(id), 'ends_at'))).toBe(endsAtMs); // not in the anti-sniping window
		// Move the end close, as the tester does by editing times in the test database and Redis.
		const soon = (await redisNow()) + 200;
		await redis.hset(auctionKey(id), 'ends_at', soon);
		await jobs.schedule(id, 200);

		await until(() => ended.length > 0 && toSeller.length > 0 && toAnn.length > 0);
		expect(await redisNow()).toBeGreaterThanOrEqual(soon + 2000);
		expect(ended).toEqual([{ auctionId: id, winner: { id: ann, name: 'Ann', avatar: null }, finalPrice: 1000, status: 'ended' }]);
		expect(await row(id)).toEqual({ status: 'ended', winner_id: ann, final_price: 1000 });
		expect(await redis.exists(auctionKey(id))).toBe(0);
		expect(toAnn[0]!.notification).toMatchObject({ type: 'won', auctionId: id });
		expect(toSeller[0]!.notification).toMatchObject({ type: 'sold', auctionId: id });
		expect(toSeller[0]!.unreadCount).toBeGreaterThanOrEqual(1);
		await until(async () => (await queue.getJob(endJobId(id))) === undefined);

		const list = await request(apiUrl).get('/notifications').set('Authorization', `Bearer ${signToken(ann, SECRET)}`);
		expect(list.body.items[0]).toMatchObject({ type: 'won', auction: { id, title: 'Ending flow lot', image: null } });
		const foreign = await request(apiUrl)
			.post(`/notifications/${list.body.items[0].id}/read`)
			.set('Authorization', `Bearer ${signToken(bob, SECRET)}`);
		expect(foreign.status).toBe(404);
	});

	it('no bids: unsold, and a second job for the same auction does nothing but drop a leftover hash', async () => {
		const { id } = await makeAuction({ endsInMs: 100 });
		const watcher = await watch(id);
		const ended = collect<AuctionEndedPayload>(watcher, 'auction:ended');
		await closed(id);
		await until(() => ended.length > 0);
		expect(ended).toEqual([{ auctionId: id, winner: null, finalPrice: null, status: 'unsold' }]);
		expect(await noteTypes(id)).toEqual(['unsold']);

		await until(async () => (await queue.getJob(endJobId(id))) === undefined);
		await redis.hset(auctionKey(id), 'ends_at', 1);
		await jobs.schedule(id, 0);
		await until(async () => (await redis.exists(auctionKey(id))) === 0 && (await queue.getJob(endJobId(id))) === undefined);
		await sleep(200);
		expect(ended).toHaveLength(1);
		expect(await noteTypes(id)).toEqual(['unsold']);
	});

	it('a job for an auction that does not exist completes quietly', async () => {
		await jobs.schedule(2_000_000_000, 0);
		await until(async () => (await queue.getJob(endJobId(2_000_000_000))) === undefined);
	});

	it('jobs are added with attempts and backoff, and a failed run is retried', async () => {
		const { id } = await makeAuction({ job: false, endsInMs: -3000 });
		let runs = 0;
		hooks.beforeEnd = async (auctionId) => {
			if (auctionId === id && runs++ === 0) throw new Error('postgres hiccup');
		};
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		await jobs.schedule(id, 60_000);
		const job = (await queue.getJob(endJobId(id)))!;
		expect(job.opts.attempts).toBeGreaterThan(1);
		expect(job.opts.backoff).toMatchObject({ type: 'exponential' });
		await job.promote();
		await closed(id);
		expect(runs).toBe(2);
	});

	// ---------- B5.2 ----------

	it('extended once and twice: ends only after the final endsAt + 2 s and keeps the same job id', async () => {
		const { id } = await makeAuction({ endsInMs: 300 });
		const jobId = endJobId(id);
		const first = (await redisNow()) + 1500;
		await redis.hset(auctionKey(id), 'ends_at', first); // extension 1, before the job fires
		await sleep(900); // the job has fired at the original end and moved itself
		expect((await row(id)).status).toBe('active');
		expect(await queue.getJobState(jobId)).toBe('delayed');

		const final = (await redisNow()) + 4000;
		await redis.hset(auctionKey(id), 'ends_at', final); // extension 2
		await sleep(first + 2000 - (await redisNow()) + 500); // past the first extension's closing time
		expect((await row(id)).status).toBe('active');
		expect(await queue.getJobState(jobId)).toBe('delayed');
		expect((await queue.getDelayed()).map((j) => j.id).filter((x) => x === jobId)).toEqual([jobId]);

		await closed(id);
		expect(await redisNow()).toBeGreaterThanOrEqual(final + 2000);
		await until(async () => (await queue.getJob(jobId)) === undefined);
	});

	it('a real anti-sniping extension leaves the job alone; it postpones itself when it fires', async () => {
		const { id, endsAtMs } = await makeAuction({ endsInMs: 700 });
		const res = await bid(id, ann, 1000);
		expect(res.body.extended).toBe(true);
		await sleep(1500);
		expect((await row(id)).status).toBe('active');
		const job = (await queue.getJob(endJobId(id)))!;
		expect(await job.getState()).toBe('delayed');
		expect(job.attemptsMade).toBe(0); // postponing is not a failure
		expect(Number(await redis.hget(auctionKey(id), 'ends_at'))).toBe(endsAtMs + 120_000);
		await queue.remove(endJobId(id));
	});

	it('no bid is possible after endsAt, even before the auction is closed', async () => {
		const { id } = await makeAuction({ endsInMs: -100, job: false });
		const res = await bid(id, ann, 1000);
		expect([res.status, res.body.error]).toEqual([409, 'auction_ended']);
		expect(await bidCount(id)).toBe(0);
	});

	it('without a hash the Postgres ends_at decides', async () => {
		const { id, endsAtMs } = await makeAuction({ endsInMs: 500, hash: false });
		await sleep(1200);
		expect((await row(id)).status).toBe('active');
		await closed(id);
		expect(await redisNow()).toBeGreaterThanOrEqual(endsAtMs + 2000);
	});

	// ---------- bids against a closing auction ----------

	it('a bid still in flight at the close is refused: 500, never stored, never wins, hash not recreated', async () => {
		const { id } = await makeAuction({ endsInMs: 200_000, job: false });
		hooks.beforeRecord = () => closed(id); // Lua has accepted; Postgres is reached only after the worker is done
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const pending = bid(id, ann, 1000).then((r) => r);
		await until(async () => (await redis.hget(auctionKey(id), 'bid_count')) === '1');
		await redis.hset(auctionKey(id), 'ends_at', 1); // time is up while the insert is still on its way
		await jobs.schedule(id, 0);
		const res = await pending;
		expect([res.status, res.body.error]).toEqual([500, 'internal_error']);
		expect(await row(id)).toEqual({ status: 'unsold', winner_id: null, final_price: null });
		expect(await bidCount(id)).toBe(0);
		expect(await redis.exists(auctionKey(id))).toBe(0); // revertBid must not bring it back
	});

	it('a closed auction with a leftover hash refuses the bid and the hash is put back as it was', async () => {
		const { id } = await makeAuction({ job: false });
		await createPgEndingStore(pool).close(id);
		const before = await redis.hgetall(auctionKey(id));
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		expect((await bid(id, ann, 1000)).status).toBe(500);
		expect(await redis.hgetall(auctionKey(id))).toEqual(before);
		expect(await bidCount(id)).toBe(0);
	});

	// ---------- B5.4 ----------

	describe('startup reconciliation', () => {
		/** Limited to this suite's auctions: the shared test database may hold other (seeded) ones. */
		const reconcile = (ids: number[]) => {
			const store = createPgEndingStore(pool);
			return createReconciliation({
				store: {
					listActive: async () => (await store.listActive()).filter((a) => ids.includes(a.id)),
					findClosedIds: (all) => store.findClosedIds(all.filter((id) => ids.includes(id))),
				},
				hashes,
				jobs,
				now: () => new Date(),
			}).run();
		};

		it('rebuilds a missing hash and job; bidding then works against the rebuilt values', async () => {
			const { id, endsAtMs } = await makeAuction({ hash: false, job: false });
			await pool.query('INSERT INTO bids (auction_id, user_id, amount) VALUES ($1, $2, 1200)', [id, bob]);
			await pool.query('UPDATE auctions SET current_price = 1200 WHERE id = $1', [id]);
			await reconcile([id]);
			expect(await redis.hgetall(auctionKey(id))).toEqual({
				current_price: '1200',
				leader_id: String(bob),
				bid_count: '1',
				ends_at: String(endsAtMs),
				status: 'active',
				seller_id: String(seller),
				start_price: '1000',
				min_increment: '100',
			});
			expect(await queue.getJobState(endJobId(id))).toBe('delayed');
			expect((await bid(id, ann, 1300)).status).toBe(201);
		});

		it('never overwrites an existing hash and leaves a living job alone', async () => {
			const { id } = await makeAuction();
			await redis.hset(auctionKey(id), 'current_price', 5000, 'bid_count', 3);
			const before = await redis.hgetall(auctionKey(id));
			const stamp = (await queue.getJob(endJobId(id)))!.timestamp;
			await reconcile([id]);
			expect(await redis.hgetall(auctionKey(id))).toEqual(before);
			expect((await queue.getJob(endJobId(id)))!.timestamp).toBe(stamp);
		});

		it('replaces a failed job', async () => {
			const { id } = await makeAuction({ job: false });
			// A second queue with a worker that always throws, to produce a genuinely failed job.
			const other = new Queue(`${queueName}-failed`, { connection: redis });
			const breaker = new Worker(other.name, async () => Promise.reject(new Error('broken')), { connection: workerRedis });
			try {
				await other.add('end-auction', { auctionId: id }, { jobId: endJobId(id), attempts: 1 });
				await until(async () => (await other.getJobState(endJobId(id))) === 'failed');
				const otherJobs = createBullEndJobs(other);
				expect(await otherJobs.state(id)).toBe('dead');
				await breaker.close();
				const store = createPgEndingStore(pool);
				await createReconciliation({
					store: { listActive: async () => (await store.listActive()).filter((a) => a.id === id), findClosedIds: async () => [] },
					hashes,
					jobs: otherJobs,
					now: () => new Date(),
				}).run();
				expect(await other.getJobState(endJobId(id))).toBe('delayed');
			} finally {
				await breaker.close();
				await other.obliterate({ force: true });
				await other.close();
			}
		});

		it('an overdue auction without a job is closed right away', async () => {
			const { id } = await makeAuction({ endsInMs: -60_000, hash: false, job: false });
			await reconcile([id]);
			await closed(id);
			await until(async () => (await redis.exists(auctionKey(id))) === 0);
		});

		it('deletes the hash left behind by a closed auction', async () => {
			const { id } = await makeAuction({ job: false });
			await createPgEndingStore(pool).close(id);
			await reconcile([id]);
			expect(await redis.exists(auctionKey(id))).toBe(0);
		});
	});
});
