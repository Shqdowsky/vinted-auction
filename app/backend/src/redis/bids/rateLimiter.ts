import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import type { BidRateLimiter } from '../../bids/types';

interface RateLimitCommand {
	bidRateLimit(key: string, windowSeconds: number): Promise<[number, number]>;
}

export interface RateLimiterOptions {
	/** Bids allowed per window (env BID_RATE_LIMIT, default 6). */
	limit: number;
	windowSeconds: number;
}

/** `ratelimit:bid:{userId}` (api.md section 8). */
const limitKey = (userId: number): string => `ratelimit:bid:${userId}`;

export function createRedisBidRateLimiter(redis: Redis, { limit, windowSeconds }: RateLimiterOptions): BidRateLimiter {
	const lua = readFileSync(fileURLToPath(new URL('./scripts/rateLimit.lua', import.meta.url)), 'utf8');
	redis.defineCommand('bidRateLimit', { numberOfKeys: 1, lua });
	const cmd = redis as unknown as RateLimitCommand;

	return {
		async hit(userId) {
			const [count, pttl] = await cmd.bidRateLimit(limitKey(userId), windowSeconds);
			if (count <= limit) return { allowed: true };
			// Round up so a client that waits exactly this long is let in; never below 1 (a 0 would mean "retry now").
			return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(pttl / 1000)) };
		},
	};
}
