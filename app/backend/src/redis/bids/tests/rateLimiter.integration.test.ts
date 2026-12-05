import type { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createRedis } from '../../../config/redis';
import { createRedisBidRateLimiter } from '../rateLimiter';
import { loadTestConfig, redisReachable } from '../../../bids/tests/testEnv';

const config = loadTestConfig('bid rate limiter tests');
const hasRedis = config ? await redisReachable(config) : false;
if (config && !hasRedis) console.warn('SKIPPING the bid rate limiter tests: Redis is not reachable.');

const key = (userId: number) => `ratelimit:bid:${userId}`;
let nextUser = 920_000_000;

describe.skipIf(!hasRedis)('bid rate limiter (real Redis)', () => {
	let redis: Redis;
	const used: number[] = [];

	beforeAll(() => {
		redis = createRedis(config!);
	});
	afterEach(async () => {
		if (used.length) await redis.del(...used.splice(0).map(key));
	});
	afterAll(async () => {
		await redis.quit();
	});

	const user = () => {
		const id = nextUser++;
		used.push(id);
		return id;
	};

	it('lets the first `limit` hits through and refuses the next one', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 6, windowSeconds: 60 });
		const id = user();
		for (let i = 0; i < 6; i++) expect(await limiter.hit(id)).toEqual({ allowed: true });
		expect(await limiter.hit(id)).toMatchObject({ allowed: false });
	});

	it('counts each user separately', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 1, windowSeconds: 60 });
		const [a, b] = [user(), user()];
		expect(await limiter.hit(a)).toEqual({ allowed: true });
		expect(await limiter.hit(a)).toMatchObject({ allowed: false });
		expect(await limiter.hit(b)).toEqual({ allowed: true });
	});

	it('gives the key a TTL of the window in the same step as the first hit', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 6, windowSeconds: 60 });
		const id = user();
		await limiter.hit(id);
		const ttl = await redis.ttl(key(id));
		expect(ttl).toBeGreaterThan(55);
		expect(ttl).toBeLessThanOrEqual(60);
	});

	it('repairs a key that has no TTL, so a user can never be blocked forever', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 6, windowSeconds: 60 });
		const id = user();
		await redis.set(key(id), '3'); // e.g. a crash between INCR and EXPIRE in an older version
		expect(await redis.ttl(key(id))).toBe(-1);
		expect(await limiter.hit(id)).toEqual({ allowed: true });
		expect(await redis.ttl(key(id))).toBeGreaterThan(0);
	});

	it('does not move the window forward on later hits', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 6, windowSeconds: 60 });
		const id = user();
		await limiter.hit(id);
		await redis.expire(key(id), 10);
		await limiter.hit(id);
		expect(await redis.ttl(key(id))).toBeLessThanOrEqual(10); // a fixed window, not a sliding one
	});

	it('answers retryAfterSeconds from the remaining TTL, rounded up and at least 1', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 1, windowSeconds: 60 });
		const id = user();
		await limiter.hit(id);
		await redis.pexpire(key(id), 4200);
		expect(await limiter.hit(id)).toEqual({ allowed: false, retryAfterSeconds: 5 });
		await redis.pexpire(key(id), 30);
		expect(await limiter.hit(id)).toEqual({ allowed: false, retryAfterSeconds: 1 });
	});

	it('allows the user again once the window has passed', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 1, windowSeconds: 60 });
		const id = user();
		await limiter.hit(id);
		await redis.del(key(id)); // what the TTL expiring does
		expect(await limiter.hit(id)).toEqual({ allowed: true });
	});

	it('is atomic: 50 parallel hits with limit 6 let exactly 6 through', async () => {
		const limiter = createRedisBidRateLimiter(redis, { limit: 6, windowSeconds: 60 });
		const id = user();
		const results = await Promise.all(Array.from({ length: 50 }, () => limiter.hit(id)));
		expect(results.filter((r) => r.allowed)).toHaveLength(6);
	});
});
