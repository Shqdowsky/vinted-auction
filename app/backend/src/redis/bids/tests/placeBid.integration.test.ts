// The Lua scripts can only be tested against a real Redis (the test index, see .env REDIS_URL_TEST).
import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createRedis } from '../../../config/redis';
import { auctionKey } from '../../keys';
import { createRedisBidScripts } from '../bidScripts';
import { loadTestConfig, redisReachable } from '../../../bids/tests/testEnv';
import type { BidScripts } from '../../../bids/types';

const config = loadTestConfig('placeBid Lua tests');
const hasRedis = config ? await redisReachable(config) : false;
if (config && !hasRedis) console.warn('SKIPPING the placeBid Lua tests: Redis is not reachable.');

const SELLER = 1001;
// A high id range keeps these hashes away from anything the other suites or the seed create.
let nextId = 910_000_000;

describe.skipIf(!hasRedis)('placeBid / revertBid Lua scripts (real Redis)', () => {
	let redis: Redis;
	let scripts: BidScripts;
	const made: number[] = [];

	beforeAll(() => {
		redis = createRedis(config!);
		scripts = createRedisBidScripts(redis);
	});
	afterEach(async () => {
		vi.useRealTimers();
		if (made.length) await redis.del(...made.splice(0).map(auctionKey));
	});
	afterAll(async () => {
		await redis.quit();
	});

	/** Redis' own clock in epoch ms: the scripts compare against this, never against Node's. */
	async function redisNow(): Promise<number> {
		const [s, us] = await redis.time();
		return Number(s) * 1000 + Math.floor(Number(us) / 1000);
	}

	async function seed(over: Record<string, string | number> = {}): Promise<number> {
		const id = nextId++;
		made.push(id);
		await redis.hset(auctionKey(id), {
			current_price: 500,
			leader_id: '',
			bid_count: 0,
			ends_at: (await redisNow()) + 3_600_000,
			status: 'active',
			seller_id: SELLER,
			start_price: 500,
			min_increment: 100,
			...over,
		});
		return id;
	}

	const hash = (id: number) => redis.hgetall(auctionKey(id));

	it('reports a missing hash and does not create one', async () => {
		const id = nextId++;
		expect(await scripts.placeBid(id, 2, 1000)).toEqual({ ok: false, reason: 'missing' });
		expect(await redis.exists(auctionKey(id))).toBe(0);
	});

	describe('rule 4: the minimum amount', () => {
		it('first bid: below start_price is too low and reports minAmount = start_price; equal is accepted', async () => {
			const id = await seed();
			expect(await scripts.placeBid(id, 2, 499)).toEqual({ ok: false, reason: 'bid_too_low', minAmount: 500 });
			expect(await hash(id)).toMatchObject({ bid_count: '0', leader_id: '' }); // a refusal changes nothing
			expect(await scripts.placeBid(id, 2, 500)).toMatchObject({ ok: true, extended: false });
		});

		it('later bids: need current_price + min_increment, reported as minAmount', async () => {
			const id = await seed();
			await scripts.placeBid(id, 2, 500);
			expect(await scripts.placeBid(id, 3, 599)).toEqual({ ok: false, reason: 'bid_too_low', minAmount: 600 });
			expect(await scripts.placeBid(id, 3, 600)).toMatchObject({ ok: true });
		});
	});

	it('success updates the hash and returns the new AND the previous values', async () => {
		const id = await seed();
		const endsAt = Number((await hash(id)).ends_at);
		expect(await scripts.placeBid(id, 2, 700)).toEqual({
			ok: true,
			extended: false,
			current: { currentPrice: 700, leaderId: 2, bidCount: 1, endsAt },
			previous: { currentPrice: 500, leaderId: null, bidCount: 0, endsAt },
		});
		expect(await scripts.placeBid(id, 3, 800)).toMatchObject({
			ok: true,
			current: { currentPrice: 800, leaderId: 3, bidCount: 2 },
			previous: { currentPrice: 700, leaderId: 2, bidCount: 1 },
		});
		expect(await hash(id)).toMatchObject({ current_price: '800', leader_id: '3', bid_count: '2' });
	});

	describe('check order', () => {
		it('1. an ended auction wins over every other refusal', async () => {
			const id = await seed({ status: 'ended' });
			expect(await scripts.placeBid(id, SELLER, 1)).toEqual({ ok: false, reason: 'auction_ended' });
		});

		it('1. time is over (Redis TIME >= ends_at) even though status is still active', async () => {
			const id = await seed({ ends_at: (await redisNow()) - 1000 });
			expect(await scripts.placeBid(id, 2, 5000)).toEqual({ ok: false, reason: 'auction_ended' });
		});

		it('2. the seller gets own_auction, before the amount is looked at', async () => {
			const id = await seed();
			expect(await scripts.placeBid(id, SELLER, 1)).toEqual({ ok: false, reason: 'own_auction' });
		});

		it('3. the current leader gets already_leading, before the amount is looked at', async () => {
			const id = await seed();
			await scripts.placeBid(id, 2, 500);
			expect(await scripts.placeBid(id, 2, 1)).toEqual({ ok: false, reason: 'already_leading' });
		});
	});

	describe('anti-sniping (rule 5)', () => {
		it('more than 120 s left: endsAt is unchanged and extended is false', async () => {
			const endsAt = (await redisNow()) + 121_000 + 1000; // 1 s of margin for the round trips
			const id = await seed({ ends_at: endsAt });
			expect(await scripts.placeBid(id, 2, 500)).toMatchObject({ ok: true, extended: false, current: { endsAt } });
			expect(Number((await hash(id)).ends_at)).toBe(endsAt);
		});

		it('120 s or less left: endsAt moves by exactly 120 s and extended is true', async () => {
			const endsAt = (await redisNow()) + 119_000;
			const id = await seed({ ends_at: endsAt });
			expect(await scripts.placeBid(id, 2, 500)).toMatchObject({
				ok: true,
				extended: true,
				current: { endsAt: endsAt + 120_000 },
				previous: { endsAt },
			});
			expect(Number((await hash(id)).ends_at)).toBe(endsAt + 120_000);
		});

		it('a bid right before the end is still extended', async () => {
			const id = await seed({ ends_at: (await redisNow()) + 1500 });
			expect(await scripts.placeBid(id, 2, 500)).toMatchObject({ ok: true, extended: true });
		});
	});

	it('uses the Redis clock, not the Node clock', async () => {
		const id = await seed({ ends_at: (await redisNow()) + 60_000 });
		// Node believes it is the year 2100; if the script used that clock the auction would look long over.
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2100-01-01T00:00:00Z'));
		expect(await scripts.placeBid(id, 2, 500)).toMatchObject({ ok: true });
	});

	it('is atomic: 50 parallel equal bids from 50 users give exactly one winner', async () => {
		const id = await seed();
		const results = await Promise.all(Array.from({ length: 50 }, (_, i) => scripts.placeBid(id, 2000 + i, 700)));
		expect(results.filter((r) => r.ok)).toHaveLength(1);
		expect(await hash(id)).toMatchObject({ current_price: '700', bid_count: '1' });
	});

	it('falls back to EVAL when the script cache was flushed', async () => {
		const id = await seed();
		await scripts.placeBid(id, 2, 500); // loads the script
		await redis.script('FLUSH');
		expect(await scripts.placeBid(id, 3, 600)).toMatchObject({ ok: true, current: { bidCount: 2 } });
		await redis.script('FLUSH');
		const ours = { currentPrice: 600, leaderId: 3, bidCount: 2, endsAt: 0 };
		const before = { currentPrice: 500, leaderId: 2, bidCount: 1, endsAt: 0 };
		expect(await scripts.revertBid(id, ours, before)).toBe(true);
	});

	describe('revertBid (CEO decision 2)', () => {
		it('restores the previous values when the hash still shows exactly our bid', async () => {
			const endsAt = (await redisNow()) + 60_000;
			const id = await seed({ ends_at: endsAt });
			const res = await scripts.placeBid(id, 2, 500);
			if (!res.ok) throw new Error('setup bid failed');
			expect(res.extended).toBe(true); // 60 s left: the revert must also undo the extension
			expect(await scripts.revertBid(id, res.current, res.previous)).toBe(true);
			expect(await hash(id)).toMatchObject({ current_price: '500', leader_id: '', bid_count: '0', ends_at: String(endsAt) });
		});

		it('does nothing when somebody bid in between', async () => {
			const id = await seed();
			const ours = await scripts.placeBid(id, 2, 500);
			if (!ours.ok) throw new Error('setup bid failed');
			await scripts.placeBid(id, 3, 700);
			expect(await scripts.revertBid(id, ours.current, ours.previous)).toBe(false);
			expect(await hash(id)).toMatchObject({ current_price: '700', leader_id: '3', bid_count: '2' });
		});

		it('does nothing for a hash that is gone', async () => {
			const snap = { currentPrice: 1, leaderId: 2, bidCount: 1, endsAt: 1 };
			expect(await scripts.revertBid(nextId++, snap, { ...snap, leaderId: null, bidCount: 0 })).toBe(false);
		});
	});
});
