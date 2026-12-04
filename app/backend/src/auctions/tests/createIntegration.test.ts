// Real create against DATABASE_URL_TEST / REDIS_URL_TEST (NODE_ENV=test is forced, so the normal URLs are never used).
// Two layers: the Postgres + disk adapters need only the database; the full stack also needs Redis.
// Everything the tests create (user, auctions, hashes, jobs, files in a temp folder) is removed afterwards.
import 'dotenv/config';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { loadConfig } from '../../config/env';
import type { Config } from '../../config/env';
import { createPool } from '../../config/pg';
import { createRedis } from '../../config/redis';
import { END_QUEUE, auctionKey, endJobId } from '../../redis/keys';
import { createDiskFileStore, createPgAuctionWriter } from '../createAdapters';
import { createBullEndJobs } from '../../redis/auctions/endJobs';
import { createRedisLiveWriter } from '../../redis/auctions/liveWriter';
import { createRedisLiveStore } from '../../redis/auctions/liveStore';
import { FakeLiveStore } from './fakes';
import { createPgAuctionRepo } from '../pgRepo';
import { createAuctionsRouter } from '../routes/auctions.routes';
import type { AuctionWriter, EndJobScheduler, FileStore, LiveWriter } from '../types';

let config: Config | undefined;
try {
	config = loadConfig({ ...process.env, NODE_ENV: 'test' });
} catch (err) {
	console.warn(`SKIPPING create-auction integration tests: test env not configured (${(err as Error).message})`);
}

const SECRET = 'integration-secret';
const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)]);

/** Is Redis answering? A short, bounded probe so an absent server skips instead of hanging for minutes. */
async function redisReachable(c: Config): Promise<boolean> {
	const probe = createRedis(c);
	try {
		const ok = await Promise.race([
			probe.ping().then(() => true),
			new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
		]);
		return ok;
	} catch {
		return false;
	} finally {
		probe.disconnect();
	}
}

const hasRedis = config ? await redisReachable(config) : false;
if (config && !hasRedis) {
	console.warn('SKIPPING the Redis + BullMQ part of the create-auction integration tests: Redis is not reachable.');
}

describe.skipIf(!config)('create auction against the real test database', () => {
	const pool = createPool(config ?? { databaseUrl: '' });
	let uploadsDir = '';
	let userId = 0;
	const createdIds = new Set<number>();

	const fakeLive: LiveWriter = { create: async () => undefined, removeHash: async () => undefined };
	const fakeJobs: EndJobScheduler = { schedule: async () => undefined, removeJob: async () => undefined };

	function appWith(over: { writer?: AuctionWriter; live?: LiveWriter; jobs?: EndJobScheduler; files?: FileStore }) {
		return createApp({
			corsOrigin: 'http://localhost:5173',
			uploadsDir,
			health: async () => ({ postgres: true, redis: true }),
			routes: [
				[
					'/auctions',
					createAuctionsRouter({
						repo: createPgAuctionRepo(pool),
						live: new FakeLiveStore(), // only the read routes use it, and this app never serves them
						create: {
							jwtSecret: SECRET,
							minAuctionSeconds: 300,
							creator: {
								writer: over.writer ?? createPgAuctionWriter(pool),
								live: over.live ?? fakeLive,
								jobs: over.jobs ?? fakeJobs,
								files: over.files ?? createDiskFileStore(uploadsDir),
								now: () => new Date(),
							},
						},
					}),
				],
			],
		});
	}

	const create = (app: ReturnType<typeof appWith>, title = 'Integration jacket', category = 'men') =>
		request(app)
			.post('/auctions')
			.set('Authorization', `Bearer ${signToken(userId, SECRET)}`)
			.field('title', title)
			.field('description', 'integration test')
			.field('category', category)
			.field('startPrice', '1234')
			.field('minIncrement', '50')
			.field('endsAt', new Date(Date.now() + 3600_000).toISOString())
			.attach('images', png, { filename: 'a.png', contentType: 'image/png' })
			.attach('images', png, { filename: 'b.png', contentType: 'image/png' });

	const countRows = async (title: string): Promise<number> =>
		(await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM auctions WHERE title = $1', [title])).rows[0]!.n;

	beforeAll(async () => {
		uploadsDir = await mkdtemp(path.join(os.tmpdir(), 'auction-create-it-'));
		const u = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash) VALUES ('Create IT', $1, 'x') RETURNING id`,
			[`create-it-${Date.now()}@example.test`],
		);
		userId = u.rows[0]!.id;
	});

	afterAll(async () => {
		// auction_images and bids go with the auctions (ON DELETE CASCADE).
		await pool.query('DELETE FROM auctions WHERE seller_id = $1', [userId]);
		await pool.query('DELETE FROM users WHERE id = $1', [userId]);
		await pool.end();
		await rm(uploadsDir, { recursive: true, force: true });
	});

	it('Postgres + disk: a create leaves one row, ordered images and the files', async () => {
		const res = await create(appWith({}), 'pg-disk-ok');
		expect(res.status, JSON.stringify(res.body)).toBe(201);
		createdIds.add(res.body.auction.id);
		const rows = await pool.query(
			'SELECT current_price, start_price, status, seller_id FROM auctions WHERE id = $1',
			[res.body.auction.id],
		);
		expect(rows.rows).toEqual([{ current_price: 1234, start_price: 1234, status: 'active', seller_id: userId }]);
		const imgs = await pool.query<{ position: number; url: string }>(
			'SELECT position, url FROM auction_images WHERE auction_id = $1 ORDER BY position',
			[res.body.auction.id],
		);
		expect(imgs.rows.map((i) => i.position)).toEqual([0, 1]);
		const files = await readdir(uploadsDir);
		for (const i of imgs.rows) expect(files).toContain(i.url.replace('/uploads/', ''));
		expect(res.body.auction.images).toEqual(imgs.rows.map((i) => ({ url: i.url, position: i.position })));
	});

	it.each(['redis', 'job', 'commit'] as const)(
		'Postgres + disk: a failure at %s leaves no row and no file',
		async (step) => {
			const before = (await readdir(uploadsDir)).length;
			const title = `pg-disk-fail-${step}`;
			const boom = () => {
				throw new Error(`forced failure at ${step}`);
			};
			const real = createPgAuctionWriter(pool);
			const app = appWith({
				writer: {
					begin: async () => {
						const tx = await real.begin();
						return step === 'commit' ? { ...tx, commit: async () => boom() } : tx;
					},
				},
				live: step === 'redis' ? { ...fakeLive, create: async () => boom() } : fakeLive,
				jobs: step === 'job' ? { ...fakeJobs, schedule: async () => boom() } : fakeJobs,
			});
			const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
			const res = await create(app, title);
			log.mockRestore();
			expect(res.status).toBe(500);
			expect(res.body.error).toBe('internal_error');
			expect(await countRows(title)).toBe(0);
			expect((await readdir(uploadsDir)).length).toBe(before);
		},
	);

	it('Postgres + disk: a validly signed token for a user that does not exist gives 401 and leaves nothing', async () => {
		const before = (await readdir(uploadsDir)).length;
		const title = 'pg-disk-ghost-seller';
		const res = await request(appWith({}))
			.post('/auctions')
			.set('Authorization', `Bearer ${signToken(2_000_000_000, SECRET)}`)
			.field('title', title)
			.field('description', '')
			.field('category', 'men')
			.field('startPrice', '1234')
			.field('minIncrement', '50')
			.field('endsAt', new Date(Date.now() + 3600_000).toISOString())
			.attach('images', png, { filename: 'a.png', contentType: 'image/png' });
		expect(res.status, JSON.stringify(res.body)).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(await countRows(title)).toBe(0);
		expect((await readdir(uploadsDir)).length).toBe(before);
	});

	it('Postgres + disk: a failure inside the insert (a NUL byte that passes through unchecked) rolls back', async () => {
		// Bypass route validation by calling the adapter directly with an input Postgres itself refuses.
		const tx = await createPgAuctionWriter(pool).begin();
		await expect(
			tx.insertAuction({
				sellerId: userId,
				title: 'bad\u0000title',
				description: '',
				category: 'men',
				startPrice: 100,
				minIncrement: 50,
				endsAt: new Date(Date.now() + 3600_000),
			}),
		).rejects.toThrow();
		await tx.rollback(); // must succeed and release the connection
		expect(pool.idleCount).toBeGreaterThan(0);
	});

	describe.skipIf(!hasRedis)('full stack with Redis and BullMQ', () => {
		// Created in beforeAll, not here: describe bodies also run when the block is skipped.
		let redis!: Redis;
		let queue!: Queue;
		let liveWriter!: LiveWriter;
		let jobs!: EndJobScheduler;
		const realApp = () => appWith({ live: liveWriter, jobs });
		/** An app that serves the read routes from the real database and Redis. */
		const readerApp = () =>
			createApp({
				corsOrigin: 'http://localhost:5173',
				uploadsDir,
				health: async () => ({ postgres: true, redis: true }),
				routes: [['/auctions', createAuctionsRouter({ repo: createPgAuctionRepo(pool), live: createRedisLiveStore(redis) })]],
			});

		beforeAll(() => {
			redis = createRedis(config!);
			queue = new Queue(END_QUEUE, { connection: redis });
			liveWriter = createRedisLiveWriter(redis);
			jobs = createBullEndJobs(queue);
		});

		afterAll(async () => {
			for (const id of createdIds) {
				await redis.del(auctionKey(id));
				await queue.remove(endJobId(id)).catch(() => undefined);
			}
			await queue.close();
			await redis.quit();
		});

		it('a real create leaves the row, the images, one hash with the right fields and one job with the right delay', async () => {
			const title = 'full-ok';
			const before = Date.now();
			const res = await create(realApp(), title);
			expect(res.status, JSON.stringify(res.body)).toBe(201);
			const id: number = res.body.auction.id;
			createdIds.add(id);
			const endsMs = Date.parse(res.body.auction.endsAt);

			expect(await countRows(title)).toBe(1);
			expect(await redis.hgetall(auctionKey(id))).toEqual({
				current_price: '1234',
				leader_id: '',
				bid_count: '0',
				ends_at: String(endsMs),
				status: 'active',
				seller_id: String(userId),
				start_price: '1234',
				min_increment: '50',
			});
			const job = await queue.getJob(endJobId(id));
			expect(job, 'delayed job end-auction-{id} exists').toBeTruthy();
			expect(await job!.getState()).toBe('delayed');
			// delay = endsAt - the moment of the call: between the two clock readings around the request.
			expect(job!.opts.delay).toBeGreaterThan(endsMs - Date.now() - 1000);
			expect(job!.opts.delay).toBeLessThanOrEqual(endsMs - before);
			expect(job!.data).toEqual({ auctionId: id });
		});

		it('a real create is visible in GET /auctions and GET /auctions/:id', async () => {
			const res = await create(realApp(), 'full-visible');
			expect(res.status).toBe(201);
			const id: number = res.body.auction.id;
			createdIds.add(id);
			const reader = readerApp();
			const detail = await request(reader).get(`/auctions/${id}`);
			expect(detail.status).toBe(200);
			expect(detail.body.auction).toMatchObject({
				id,
				title: 'full-visible',
				status: 'active',
				currentPrice: 1234,
				bidCount: 0,
				leaderId: null,
			});
			expect(detail.body.auction.images).toEqual(res.body.auction.images);
			const list = await request(reader).get('/auctions?q=full-visible&sort=newest');
			expect(list.body.items.map((i: { id: number }) => i.id)).toContain(id);
			expect(list.body.items[0].image).toBe(res.body.auction.images[0].url);
		});

		it.each(['designer', 'books_media'])('category %s can be created and filtered on', async (category) => {
			const title = `full-category-${category}`;
			const res = await create(realApp(), title, category);
			expect(res.status, JSON.stringify(res.body)).toBe(201);
			const id: number = res.body.auction.id;
			createdIds.add(id);
			expect(res.body.auction.category).toBe(category);

			const reader = readerApp();
			const list = await request(reader).get(`/auctions?category=${category}&q=${title}`);
			expect(list.status, JSON.stringify(list.body)).toBe(200);
			expect(list.body.items).toMatchObject([{ id, category }]);
			const other = await request(reader).get(`/auctions?category=men&q=${title}`);
			expect(other.body.items).toEqual([]);
		});

		it('an unknown category is a validation_error on create and on the list', async () => {
			const created = await create(realApp(), 'full-category-unknown', 'entertainment');
			expect(created.status, JSON.stringify(created.body)).toBe(400);
			expect(created.body.error).toBe('validation_error');
			const list = await request(readerApp()).get('/auctions?category=entertainment');
			expect(list.status).toBe(400);
			expect(list.body.error).toBe('validation_error');
			expect(await countRows('full-category-unknown')).toBe(0);
		});

		it.each(['insertImages', 'redis', 'job', 'commit'] as const)(
			'a failure just after the real %s write leaves no row, no hash, no job and no file',
			async (step) => {
				const title = `full-fail-${step}`;
				const before = (await readdir(uploadsDir)).length;
				const boom = () => {
					throw new Error(`forced failure at ${step}`);
				};
				const real = createPgAuctionWriter(pool);
				const seen: number[] = [];
				const app = appWith({
					writer: {
						begin: async () => {
							const tx = await real.begin();
							return {
								...tx,
								insertImages: async (id, imgs) => {
									seen.push(id);
									await tx.insertImages(id, imgs);
									if (step === 'insertImages') boom();
								},
								commit: async () => (step === 'commit' ? boom() : tx.commit()),
							};
						},
					},
					live: {
						...liveWriter,
						create: async (id, f) => {
							await liveWriter.create(id, f); // really written, then failed: cleanup must remove it
							if (step === 'redis') boom();
						},
					},
					jobs: {
						...jobs,
						schedule: async (id, d) => {
							await jobs.schedule(id, d);
							if (step === 'job') boom();
						},
					},
				});
				const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
				const res = await create(app, title);
				log.mockRestore();
				expect(res.status).toBe(500);
				expect(await countRows(title)).toBe(0);
				expect((await readdir(uploadsDir)).length).toBe(before);
				expect(seen).toHaveLength(1);
				const id = seen[0]!;
				expect(await redis.exists(auctionKey(id))).toBe(0);
				expect(await queue.getJob(endJobId(id))).toBeUndefined();
				expect((await pool.query('SELECT 1 FROM auction_images WHERE auction_id = $1', [id])).rowCount).toBe(0);
			},
		);
	});
});
