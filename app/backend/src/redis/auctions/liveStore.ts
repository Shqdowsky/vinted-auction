import { AUCTION_STATUSES } from '@auction/shared';
import type { AuctionStatus } from '@auction/shared';
import type { Redis } from 'ioredis';
import { auctionKey } from '../keys';
import type { LiveAuction, LiveStore } from '../../auctions/types';

/** Parses a non-negative integer hash field, or undefined when absent or garbled. */
function int(v: string | undefined): number | undefined {
	if (v === undefined || !/^\d+$/.test(v)) return undefined;
	const n = Number(v);
	return Number.isSafeInteger(n) ? n : undefined;
}

/** Turns a raw Redis hash into LiveAuction, or null when a required field is missing or unusable. */
export function parseLiveHash(h: Record<string, string>): LiveAuction | null {
	const currentPrice = int(h.current_price);
	const bidCount = int(h.bid_count);
	const endsAtMs = int(h.ends_at);
	if (currentPrice === undefined || bidCount === undefined || endsAtMs === undefined) return null;
	const status = AUCTION_STATUSES.includes(h.status as AuctionStatus) ? (h.status as AuctionStatus) : undefined;
	// '' means "no bids yet" (see the seed); anything non-numeric is treated the same way.
	const leader = int(h.leader_id);
	return { currentPrice, bidCount, endsAt: new Date(endsAtMs), status, leaderId: leader ?? null };
}

export function createRedisLiveStore(redis: Redis): LiveStore {
	return {
		async getMany(ids) {
			const out = new Map<number, LiveAuction>();
			if (ids.length === 0) return out;
			try {
				// One pipeline = one round trip for the whole page.
				const pipeline = redis.pipeline();
				for (const id of ids) pipeline.hgetall(auctionKey(id));
				const results = (await pipeline.exec()) ?? [];
				results.forEach(([err, hash], i) => {
					if (err || !hash) return;
					const live = parseLiveHash(hash as Record<string, string>);
					if (live) out.set(ids[i]!, live);
				});
			} catch (err) {
				// Redis being down must not take the read-only endpoints down: callers fall back to Postgres.
				console.warn('redis live lookup failed:', err instanceof Error ? err.message : err);
			}
			return out;
		},
	};
}
