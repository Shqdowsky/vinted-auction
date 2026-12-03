import type { BidNewPayload, BidOutbidPayload, User } from '@auction/shared';
import type { NotificationRow } from '../notifications/types';

/** The four live values of an auction that a bid changes. `endsAt` is epoch milliseconds (the Redis hash format). */
export interface LiveSnapshot {
	currentPrice: number;
	/** Null when nobody has bid yet (the hash stores an empty string). */
	leaderId: number | null;
	bidCount: number;
	endsAt: number;
}

/** Why the Lua script refused a bid, in the order the script checks them. `missing` = no usable hash in Redis. */
export type BidRefusal = 'missing' | 'auction_ended' | 'own_auction' | 'already_leading';

export type PlaceBidOutcome =
	| { ok: true; current: LiveSnapshot & { leaderId: number }; previous: LiveSnapshot; extended: boolean }
	| { ok: false; reason: BidRefusal }
	| { ok: false; reason: 'bid_too_low'; minAmount: number };

/** The two Redis Lua scripts. Redis `TIME` is the only clock they use. */
export interface BidScripts {
	placeBid(auctionId: number, userId: number, amount: number): Promise<PlaceBidOutcome>;
	/**
	 * Restores `previous` only if the hash still shows exactly `ours` (same price, leader and count).
	 * Returns false when somebody bid in between and nothing was changed.
	 */
	revertBid(auctionId: number, ours: LiveSnapshot, previous: LiveSnapshot): Promise<boolean>;
}

export type RateLimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/** Fixed window of N hits per user. Every call counts as one hit. */
export interface BidRateLimiter {
	hit(userId: number): Promise<RateLimitDecision>;
}

/** What the database tells us after the bid row is stored. */
export interface RecordedBid {
	id: number;
	createdAt: Date;
	auctionTitle: string;
	bidder: User;
	/** The saved `outbid` notification, or null when nobody was to be told. */
	outbid: NotificationRow | null;
}

export interface BidStore {
	/**
	 * One transaction: move the auction row forward (never backwards), insert the bid and, for `outbidUserId`,
	 * the `outbid` notification. Refused (plain error) unless the auction row is still `active`.
	 * Throws UserNotFoundError when the bidder no longer exists.
	 */
	record(input: { auctionId: number; userId: number; amount: number; endsAt: Date; outbidUserId: number | null }): Promise<RecordedBid>;
	/** Used only when the Redis hash is missing. */
	auctionExists(auctionId: number): Promise<boolean>;
}

/** Socket side effects. The service never imports Socket.IO. Implementations may throw; the caller logs it. */
export interface LiveEvents {
	bidNew(auctionId: number, payload: BidNewPayload): void;
	bidOutbid(userId: number, payload: BidOutbidPayload): void;
}
