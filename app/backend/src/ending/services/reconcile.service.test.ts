import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activeAuction, FakeEndingStore, FakeEndJobs, FakeLiveHashes, NOW_MS } from '../tests/fakes';
import { createReconciliation } from './reconcile.service';

function setup() {
	const deps = { store: new FakeEndingStore(), hashes: new FakeLiveHashes(), jobs: new FakeEndJobs(), now: () => new Date(NOW_MS) };
	return { ...deps, run: () => createReconciliation(deps).run() };
}

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('startup reconciliation', () => {
	it('rebuilds a missing hash from the Postgres values', async () => {
		const { store, hashes, run } = setup();
		store.active = [activeAuction()];
		await run();
		expect(hashes.hashes.get(9)).toEqual({
			current_price: '900',
			leader_id: '8',
			bid_count: '2',
			ends_at: String(NOW_MS + 60_000),
			status: 'active',
			seller_id: '3',
			start_price: '500',
			min_increment: '50',
		});
	});

	it("stores '' as the leader of an auction without bids", async () => {
		const { store, hashes, run } = setup();
		store.active = [activeAuction({ leaderId: null, bidCount: 0 })];
		await run();
		expect(hashes.hashes.get(9)!.leader_id).toBe('');
	});

	it('leaves an existing hash and a living job alone', async () => {
		const { store, hashes, jobs, run } = setup();
		store.active = [activeAuction()];
		hashes.hashes.set(9, { current_price: '1000' });
		jobs.states.set(9, 'alive');
		await run();
		expect(hashes.hashes.get(9)).toEqual({ current_price: '1000' });
		expect(jobs.scheduled).toEqual([]);
		expect(jobs.removed).toEqual([]);
	});

	it('adds a missing job, replaces a dead one, and uses delay 0 when overdue', async () => {
		const { store, jobs, run } = setup();
		store.active = [activeAuction({ id: 1 }), activeAuction({ id: 2, endsAt: new Date(NOW_MS - 60_000) })];
		jobs.states.set(2, 'dead');
		await run();
		expect(jobs.removed).toEqual([2]);
		expect(jobs.scheduled).toEqual([
			{ auctionId: 1, delayMs: 60_000 },
			{ auctionId: 2, delayMs: 0 },
		]);
	});

	it('deletes hashes of closed auctions only', async () => {
		const { store, hashes, run } = setup();
		hashes.hashes.set(4, {}); // closed
		hashes.hashes.set(5, {}); // unknown to Postgres: could be a create that has not committed yet
		store.closedIds = [4];
		await run();
		expect(await hashes.listIds()).toEqual([5]);
	});

	it('one failing auction is logged and does not stop the rest', async () => {
		const { store, hashes, jobs, run } = setup();
		store.active = [activeAuction({ id: 1 }), activeAuction({ id: 2 })];
		hashes.failFor = [1, 4];
		hashes.hashes.set(4, {});
		hashes.hashes.set(6, {});
		store.closedIds = [4, 6];
		await expect(run()).resolves.toBeUndefined();
		expect(jobs.scheduled.map((j) => j.auctionId)).toEqual([2]);
		expect(await hashes.listIds()).toEqual([4, 2]);
		expect(console.error).toHaveBeenCalledTimes(2);
	});

	it('never rejects, even when Postgres is down', async () => {
		const { store, run } = setup();
		store.listActive = async () => {
			throw new Error('postgres down');
		};
		store.findClosedIds = store.listActive as never;
		await expect(run()).resolves.toBeUndefined();
		expect(console.error).toHaveBeenCalled();
	});
});
