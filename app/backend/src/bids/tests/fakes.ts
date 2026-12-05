// In-memory test doubles for the bid ports. The Lua scripts themselves are tested against a real Redis;
// these only let the service and route tests choose what the scripts, the limiter and the database answer.
import type { BidNewPayload, BidOutbidPayload } from '@auction/shared';
import { FakeNotificationPusher, noteRow } from '../../notifications/tests/fakes';
import type {
	BidRateLimiter,
	BidScripts,
	BidStore,
	LiveEvents,
	LiveSnapshot,
	PlaceBidOutcome,
	RateLimitDecision,
	RecordedBid,
} from '../types';

/** One shared, ordered log lets a test assert the order of calls across several fakes. */
export type CallLog = string[];

export const ENDS_AT_MS = Date.parse('2026-12-01T10:00:00.000Z');

export function successOutcome(over: { userId?: number; amount?: number; previousLeaderId?: number | null; extended?: boolean } = {}): PlaceBidOutcome {
	const { userId = 5, amount = 700, previousLeaderId = null, extended = false } = over;
	const previousCount = previousLeaderId === null ? 0 : 3;
	return {
		ok: true,
		extended,
		current: { currentPrice: amount, leaderId: userId, bidCount: previousCount + 1, endsAt: ENDS_AT_MS + (extended ? 120_000 : 0) },
		previous: { currentPrice: 500, leaderId: previousLeaderId, bidCount: previousCount, endsAt: ENDS_AT_MS },
	};
}

export class FakeBidScripts implements BidScripts {
	outcome: PlaceBidOutcome = successOutcome();
	placeCalls: Array<{ auctionId: number; userId: number; amount: number }> = [];
	revertCalls: Array<{ auctionId: number; ours: LiveSnapshot; previous: LiveSnapshot }> = [];
	revertResult = true;
	revertError: Error | undefined;

	constructor(private readonly log: CallLog = []) {}

	async placeBid(auctionId: number, userId: number, amount: number): Promise<PlaceBidOutcome> {
		this.log.push('placeBid');
		this.placeCalls.push({ auctionId, userId, amount });
		return this.outcome;
	}

	async revertBid(auctionId: number, ours: LiveSnapshot, previous: LiveSnapshot): Promise<boolean> {
		this.log.push('revertBid');
		this.revertCalls.push({ auctionId, ours, previous });
		if (this.revertError) throw this.revertError;
		return this.revertResult;
	}
}

export class FakeRateLimiter implements BidRateLimiter {
	decision: RateLimitDecision = { allowed: true };
	hits: number[] = [];

	constructor(private readonly log: CallLog = []) {}

	async hit(userId: number): Promise<RateLimitDecision> {
		this.log.push('limiter');
		this.hits.push(userId);
		return this.decision;
	}
}

export class FakeBidStore implements BidStore {
	records: Array<Parameters<BidStore['record']>[0]> = [];
	/** Errors thrown by the next record() calls, one per call, oldest first. */
	failures: Error[] = [];
	exists = true;
	bidder = { id: 5, name: 'Bea', avatar: null as string | null };
	nextId = 1;

	constructor(private readonly log: CallLog = []) {}

	async record(input: Parameters<BidStore['record']>[0]): Promise<RecordedBid> {
		this.log.push('record');
		this.records.push(input);
		const failure = this.failures.shift();
		if (failure) throw failure;
		return {
			id: this.nextId++,
			createdAt: new Date('2026-12-01T09:00:00.000Z'),
			auctionTitle: 'Red jacket',
			bidder: { ...this.bidder, id: input.userId },
			outbid: input.outbidUserId === null ? null : noteRow({ userId: input.outbidUserId, auctionId: input.auctionId }),
		};
	}

	async auctionExists(): Promise<boolean> {
		return this.exists;
	}
}

export class FakeLiveEvents implements LiveEvents {
	newBids: Array<{ auctionId: number; payload: BidNewPayload }> = [];
	outbids: Array<{ userId: number; payload: BidOutbidPayload }> = [];
	/** When set, every emit throws it (after logging the attempt). */
	failWith: Error | undefined;

	constructor(private readonly log: CallLog = []) {}

	bidNew(auctionId: number, payload: BidNewPayload): void {
		this.log.push('emit:bid:new');
		if (this.failWith) throw this.failWith;
		this.newBids.push({ auctionId, payload });
	}

	bidOutbid(userId: number, payload: BidOutbidPayload): void {
		this.log.push('emit:bid:outbid');
		if (this.failWith) throw this.failWith;
		this.outbids.push({ userId, payload });
	}
}

/** All four fakes wired to one call log. */
export function fakeBidStack() {
	const log: CallLog = [];
	return {
		log,
		scripts: new FakeBidScripts(log),
		limiter: new FakeRateLimiter(log),
		store: new FakeBidStore(log),
		events: new FakeLiveEvents(log),
		notifier: new FakeNotificationPusher(log),
	};
}
