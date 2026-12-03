import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import { auctionKey } from '../keys';
import type { AuctionLookup } from '../../socket/types';

/**
 * Redis first (one cheap EXISTS; the auctions grid joins up to 50 rooms at once), Postgres second for auctions
 * whose hash is gone (finished ones can still be watched). A Redis outage must not make every join fail.
 */
export function createAuctionLookup(redis: Pick<Redis, 'exists'>, pool: Pick<Pool, 'query'>): AuctionLookup {
	return {
		async exists(auctionId) {
			try {
				if ((await redis.exists(auctionKey(auctionId))) === 1) return true;
			} catch (err) {
				console.warn('redis exists failed in auction:join, asking Postgres:', err instanceof Error ? err.message : err);
			}
			const res = await pool.query('SELECT 1 FROM auctions WHERE id = $1', [auctionId]);
			return (res.rowCount ?? 0) > 0;
		},
	};
}
