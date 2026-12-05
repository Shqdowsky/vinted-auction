import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeNotificationPusher } from '../../notifications/tests/fakes';
import { FakeEndClock, FakeEndingEvents, FakeEndingStore, FakeLiveHashes, NOW_MS, soldAuction } from '../tests/fakes';
import { createAuctionEnder } from './endAuction.service';

function setup() {
	const log: string[] = [];
	const deps = {
		store: new FakeEndingStore(log),
		clock: new FakeEndClock(),
		hashes: new FakeLiveHashes(log),
		events: new FakeEndingEvents(log),
		notifier: new FakeNotificationPusher(log),
	};
	deps.hashes.hashes.set(9, {});
	return { ...deps, log, ender: createAuctionEnder(deps) };
}

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('ending an auction: when', () => {
	it.each([
		[NOW_MS + 60_000, 62_000], // fired early after an extension
		[NOW_MS, 2000], // fired exactly at endsAt, as scheduled at creation
		[NOW_MS - 1999, 1],
	])('waits until endsAt + 2 s (endsAt %d)', async (endsAtMs, waitMs) => {
		const { ender, clock, store, hashes } = setup();
		clock.endsAtMs = endsAtMs;
		expect(await ender.end(9)).toEqual({ kind: 'early', waitMs });
		expect(store.closeCalls).toEqual([]);
		expect(hashes.hashes.has(9)).toBe(true);
	});

	it('closes once endsAt + 2 s is reached', async () => {
		const { ender, store } = setup();
		expect(await ender.end(9)).toEqual({ kind: 'closed' });
		expect(store.closeCalls).toEqual([9]);
	});

	it('without a hash it uses the Postgres ends_at', async () => {
		const { ender, clock, store } = setup();
		clock.endsAtMs = null;
		store.endsAt = new Date(NOW_MS + 10_000);
		expect(await ender.end(9)).toEqual({ kind: 'early', waitMs: 12_000 });
		store.endsAt = new Date(NOW_MS - 5000);
		expect(await ender.end(9)).toEqual({ kind: 'closed' });
	});
});

describe('ending an auction: after the commit', () => {
	it('deletes the hash, emits auction:ended, then pushes each notification', async () => {
		const { ender, log, hashes, events, notifier } = setup();
		await ender.end(9);
		expect(log).toEqual(['close', 'removeHash', 'emit:auction:ended', 'push:won', 'push:sold']);
		expect(hashes.hashes.has(9)).toBe(false);
		expect(events.ended).toEqual([{ auctionId: 9, payload: soldAuction().result }]);
		expect(notifier.pushed.map((n) => n.userId)).toEqual([8, 3]);
	});

	it('every step still runs when the earlier ones fail, and the job does not fail', async () => {
		const { ender, hashes, events, notifier } = setup();
		hashes.failFor = [9];
		events.failWith = new Error('socket down');
		notifier.failFor = 8;
		expect(await ender.end(9)).toEqual({ kind: 'closed' });
		expect(notifier.pushed.map((n) => n.type)).toEqual(['sold']);
		expect(console.error).toHaveBeenCalledTimes(3);
	});

	it('already closed or unknown auction: only the leftover hash is deleted', async () => {
		const { ender, store, clock, log, events, notifier } = setup();
		store.closed = null;
		clock.endsAtMs = null;
		expect(await ender.end(9)).toEqual({ kind: 'noop' });
		expect(log).toEqual(['close', 'removeHash']);
		expect(events.ended).toEqual([]);
		expect(notifier.pushed).toEqual([]);
	});

	it('a failed transaction fails the job (BullMQ retries it) and leaves the hash', async () => {
		const { ender, store, hashes, events } = setup();
		store.close = async () => {
			throw new Error('postgres down');
		};
		await expect(ender.end(9)).rejects.toThrow('postgres down');
		expect(hashes.hashes.has(9)).toBe(true);
		expect(events.ended).toEqual([]);
	});
});
