// In-memory test doubles for the ending ports. The SQL, the Lua script and BullMQ are covered by integration tests.
import type { AuctionEndedPayload } from '@auction/shared';
import { noteRow } from '../../notifications/tests/fakes';
import type { ActiveAuction, ClosedAuction, EndClock, EndingEvents, EndingStore, EndJobs, EndJobState, LiveHashes } from '../types';

export const NOW_MS = Date.parse('2026-12-01T10:00:00.000Z');

export function soldAuction(id = 9): ClosedAuction {
	return {
		result: { auctionId: id, winner: { id: 8, name: 'Wes', avatar: null }, finalPrice: 900, status: 'ended' },
		notifications: [noteRow({ id: 1, userId: 8, type: 'won', auctionId: id }), noteRow({ id: 2, userId: 3, type: 'sold', auctionId: id })],
	};
}

export function activeAuction(over: Partial<ActiveAuction> = {}): ActiveAuction {
	return {
		id: 9,
		sellerId: 3,
		startPrice: 500,
		minIncrement: 50,
		currentPrice: 900,
		leaderId: 8,
		bidCount: 2,
		endsAt: new Date(NOW_MS + 60_000),
		...over,
	};
}

export class FakeEndingStore implements EndingStore {
	closed: ClosedAuction | null = soldAuction();
	closeCalls: number[] = [];
	endsAt: Date | null = null;
	active: ActiveAuction[] = [];
	closedIds: number[] = [];

	constructor(private readonly log: string[] = []) {}

	async close(auctionId: number) {
		this.log.push('close');
		this.closeCalls.push(auctionId);
		return this.closed;
	}

	async findActiveEndsAt() {
		return this.endsAt;
	}

	async listActive() {
		return this.active;
	}

	async findClosedIds(ids: number[]) {
		return ids.filter((id) => this.closedIds.includes(id));
	}
}

export class FakeEndClock implements EndClock {
	endsAtMs: number | null = NOW_MS - 2000;

	async read() {
		return { nowMs: NOW_MS, endsAtMs: this.endsAtMs };
	}
}

export class FakeLiveHashes implements LiveHashes {
	hashes = new Map<number, Record<string, string>>();
	/** createIfAbsent / remove for these ids reject. */
	failFor: number[] = [];

	constructor(private readonly log: string[] = []) {}

	async createIfAbsent(id: number, fields: Record<string, string>) {
		if (this.failFor.includes(id)) throw new Error('redis hiccup');
		if (this.hashes.has(id)) return false;
		this.hashes.set(id, fields);
		return true;
	}

	async listIds() {
		return [...this.hashes.keys()];
	}

	async remove(id: number) {
		this.log.push('removeHash');
		if (this.failFor.includes(id)) throw new Error('redis hiccup');
		this.hashes.delete(id);
	}
}

export class FakeEndJobs implements EndJobs {
	states = new Map<number, EndJobState>();
	scheduled: Array<{ auctionId: number; delayMs: number }> = [];
	removed: number[] = [];

	async state(id: number): Promise<EndJobState> {
		return this.states.get(id) ?? 'missing';
	}

	async schedule(auctionId: number, delayMs: number) {
		this.scheduled.push({ auctionId, delayMs });
	}

	async removeJob(id: number) {
		this.removed.push(id);
	}
}

export class FakeEndingEvents implements EndingEvents {
	ended: Array<{ auctionId: number; payload: AuctionEndedPayload }> = [];
	failWith: Error | undefined;

	constructor(private readonly log: string[] = []) {}

	auctionEnded(auctionId: number, payload: AuctionEndedPayload): void {
		this.log.push('emit:auction:ended');
		if (this.failWith) throw this.failWith;
		this.ended.push({ auctionId, payload });
	}
}
