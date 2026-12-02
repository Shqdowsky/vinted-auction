import type { PlaceBidResponse } from '@auction/shared';
import { HttpError, UserNotFoundError } from '../../errors';
import type { BidRateLimiter, BidScripts, BidStore, LiveEvents, LiveSnapshot, RecordedBid } from '../types';

export interface BidsServiceDeps {
	scripts: BidScripts;
	limiter: BidRateLimiter;
	store: BidStore;
	events: LiveEvents;
}

export interface PlaceBidInput {
	auctionId: number;
	userId: number;
	amount: number;
}

export interface BidsService {
	placeBid(input: PlaceBidInput): Promise<PlaceBidResponse>;
}

export function createBidsService({ scripts, limiter, store, events }: BidsServiceDeps): BidsService {
	/**
	 * Redis already accepted the bid, so Postgres must follow. One retry covers a dropped connection; a second
	 * failure means we cannot honour the bid, so Redis is rolled back (see `undoRedis`) and the error goes up.
	 */
	async function recordWithRetry(input: PlaceBidInput & { endsAt: Date }): Promise<RecordedBid> {
		try {
			return await store.record(input);
		} catch (err) {
			// A deleted user fails the same way every time, so retrying would only waste a round trip.
			if (err instanceof UserNotFoundError) throw err;
			console.warn(`bid insert failed for auction ${input.auctionId}, retrying once:`, errMessage(err));
			return await store.record(input);
		}
	}

	/**
	 * Compensating action (CEO decision 2). The script puts the hash back only while it still shows exactly our
	 * bid; if somebody bid in between, their values must survive, so we only log. Never throws: the caller is
	 * already reporting the real error.
	 */
	async function undoRedis(auctionId: number, ours: LiveSnapshot, previous: LiveSnapshot): Promise<void> {
		try {
			const reverted = await scripts.revertBid(auctionId, ours, previous);
			if (!reverted) {
				console.warn(`auction ${auctionId}: not reverting Redis, a later bid changed the hash (our bid ${ours.bidCount})`);
			}
		} catch (err) {
			console.error(`auction ${auctionId}: reverting the Redis hash failed, Redis and Postgres now disagree:`, err);
		}
	}

	/** Emitting is best effort: the bid is already stored, so a socket problem is logged and nothing more. */
	function emitSafely(what: string, emit: () => void): void {
		try {
			emit();
		} catch (err) {
			console.error(`emit ${what} failed:`, err);
		}
	}

	return {
		async placeBid({ auctionId, userId, amount }) {
			// Before Lua, and every request that gets here counts, even one that is then refused for being too low.
			const decision = await limiter.hit(userId);
			if (!decision.allowed) {
				throw new HttpError(429, 'rate_limited', 'Too many bids, slow down', { retryAfterSeconds: decision.retryAfterSeconds });
			}

			const outcome = await scripts.placeBid(auctionId, userId, amount);
			if (!outcome.ok) {
				switch (outcome.reason) {
					case 'bid_too_low':
						throw new HttpError(400, 'bid_too_low', 'Bid is below the minimum', { minAmount: outcome.minAmount });
					case 'own_auction':
						throw new HttpError(403, 'own_auction', 'You cannot bid on your own auction');
					case 'already_leading':
						throw new HttpError(409, 'already_leading', 'You are already the highest bidder');
					case 'auction_ended':
						throw new HttpError(409, 'auction_ended', 'This auction has ended');
					case 'missing':
						// No hash: either there is no such auction, or it is over and its hash is gone.
						if (await store.auctionExists(auctionId)) throw new HttpError(409, 'auction_ended', 'This auction has ended');
						throw new HttpError(404, 'not_found', 'Auction not found');
				}
			}

			const { current, previous, extended } = outcome;
			const endsAt = new Date(current.endsAt);

			let recorded: RecordedBid;
			try {
				// shortcut: bid ids can be out of amount order when two bids commit in the same instant; the price is
				// guarded, the history is not, revisit if it ever shows.
				recorded = await recordWithRetry({ auctionId, userId, amount, endsAt });
			} catch (err) {
				await undoRedis(auctionId, current, previous);
				throw err; // UserNotFoundError becomes 401 in app.ts, anything else a generic 500 without internals
			}

			// Only now, after the commit: nobody may see a bid that the database does not have.
			// TODO(B5.2): reschedule the BullMQ end job when `extended` is true (Phase 5, not done here).
			emitSafely('bid:new', () =>
				events.bidNew(auctionId, { auctionId, amount, bidder: recorded.bidder, bidCount: current.bidCount, endsAt: endsAt.toISOString() }),
			);
			if (previous.leaderId !== null && previous.leaderId !== userId) {
				const outbidUserId = previous.leaderId;
				emitSafely('bid:outbid', () =>
					events.bidOutbid(outbidUserId, { auctionId, title: recorded.auctionTitle, amount, bidder: recorded.bidder }),
				);
			}

			return {
				bid: { id: recorded.id, auctionId, amount, createdAt: recorded.createdAt.toISOString(), user: recorded.bidder },
				auction: { currentPrice: current.currentPrice, bidCount: current.bidCount, endsAt: endsAt.toISOString(), leaderId: current.leaderId },
				extended,
			};
		},
	};
}

function errMessage(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}
