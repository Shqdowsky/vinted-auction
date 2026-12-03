import { describe, expect, it } from 'vitest';
import { loadConfig } from './env';

const base = { DATABASE_URL: 'postgres://x', REDIS_URL: 'redis://x', JWT_SECRET: 's' };

describe('loadConfig: bid rate limit', () => {
	it('defaults to 6 bids per window (CEO decision, Phase 4)', () => {
		expect(loadConfig(base).bidRateLimit).toBe(6);
	});

	it('can be overridden with BID_RATE_LIMIT', () => {
		expect(loadConfig({ ...base, BID_RATE_LIMIT: '1000' }).bidRateLimit).toBe(1000);
	});
});
