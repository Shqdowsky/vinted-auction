import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { createAuctionLookup } from './auctionLookup';

function setup(over: { redis?: () => Promise<number>; pg?: () => Promise<{ rowCount: number }> } = {}) {
	const redis = { exists: vi.fn(over.redis ?? (async () => 0)) };
	const pool = { query: vi.fn(over.pg ?? (async () => ({ rowCount: 0 }))) };
	return { redis, pool, lookup: createAuctionLookup(redis, pool as unknown as Pick<Pool, 'query'>) };
}

describe('auction lookup for auction:join', () => {
	it('a live hash in Redis is enough: Postgres is not asked', async () => {
		const { lookup, redis, pool } = setup({ redis: async () => 1 });
		expect(await lookup.exists(7)).toBe(true);
		expect(redis.exists).toHaveBeenCalledWith('auction:7');
		expect(pool.query).not.toHaveBeenCalled();
	});

	it('no hash: an auction that finished or is stored only in Postgres still exists', async () => {
		const { lookup, pool } = setup({ pg: async () => ({ rowCount: 1 }) });
		expect(await lookup.exists(7)).toBe(true);
		expect(pool.query).toHaveBeenCalledWith(expect.stringContaining('FROM auctions'), [7]);
	});

	it('neither Redis nor Postgres knows it: false', async () => {
		expect(await setup().lookup.exists(7)).toBe(false);
	});

	it('Redis down: falls back to Postgres instead of failing the join', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		const { lookup } = setup({
			redis: async () => {
				throw new Error('redis down');
			},
			pg: async () => ({ rowCount: 1 }),
		});
		expect(await lookup.exists(7)).toBe(true);
	});
});
