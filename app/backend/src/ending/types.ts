import type { AuctionEndedPayload } from '@auction/shared';
import type { EndJobScheduler } from '../auctions/types';
import type { NotificationRow } from '../notifications/types';

/** What the closing transaction committed. */
export interface ClosedAuction {
	/** The `auction:ended` payload: winner and price are null when the status is `unsold`. */
	result: AuctionEndedPayload;
	/** `won` + `sold`, or `unsold`. */
	notifications: NotificationRow[];
}

/** The Postgres values a Redis hash is rebuilt from. */
export interface ActiveAuction {
	id: number;
	sellerId: number;
	startPrice: number;
	minIncrement: number;
	currentPrice: number;
	/** User of the highest bid, or null without bids. */
	leaderId: number | null;
	bidCount: number;
	endsAt: Date;
}

export interface EndingStore {
	/**
	 * One transaction: lock the auction row, continue only while it is `active`, pick the highest bid, set the final
	 * status and insert the notifications. Null (and no change at all) when the auction is missing or already closed.
	 */
	close(auctionId: number): Promise<ClosedAuction | null>;
	/** `ends_at` of an auction that is still `active`, otherwise null. */
	findActiveEndsAt(auctionId: number): Promise<Date | null>;
	listActive(): Promise<ActiveAuction[]>;
	/** Of these ids, the ones whose row exists and is no longer `active`. */
	findClosedIds(auctionIds: number[]): Promise<number[]>;
}

export interface EndClock {
	/** Redis `TIME` and the hash's `ends_at` (null when there is no usable hash), both in epoch ms. */
	read(auctionId: number): Promise<{ nowMs: number; endsAtMs: number | null }>;
}

export interface LiveHashes {
	/** Writes the hash only if the key does not exist, atomically. True when it was written. */
	createIfAbsent(auctionId: number, fields: Record<string, string>): Promise<boolean>;
	/** Ids of all `auction:{id}` hashes. */
	listIds(): Promise<number[]>;
	remove(auctionId: number): Promise<void>;
}

/** `dead`: the job is still there but will never run again (failed or completed). */
export type EndJobState = 'alive' | 'missing' | 'dead';

export interface EndJobs extends EndJobScheduler {
	state(auctionId: number): Promise<EndJobState>;
}

/** Socket side effect. Implementations may throw; the caller logs it. */
export interface EndingEvents {
	auctionEnded(auctionId: number, payload: AuctionEndedPayload): void;
}

export type EndResult = { kind: 'closed' } | { kind: 'noop' } | { kind: 'early'; waitMs: number };

export interface AuctionEnder {
	/** `early`: the auction's end (plus grace) has not been reached; come back after `waitMs`. */
	end(auctionId: number): Promise<EndResult>;
}
