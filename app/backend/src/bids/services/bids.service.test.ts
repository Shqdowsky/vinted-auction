import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, UserNotFoundError } from '../../errors';
import { ENDS_AT_MS, fakeBidStack, successOutcome } from '../tests/fakes';
import { createBidsService } from './bids.service';

function setup() {
	const stack = fakeBidStack();
	const service = createBidsService(stack);
	return { ...stack, service, place: (over: { auctionId?: number; userId?: number; amount?: number } = {}) =>
		service.placeBid({ auctionId: 9, userId: 5, amount: 700, ...over }) };
}

const httpError = async (p: Promise<unknown>) => (await p.catch((e: unknown) => e)) as HttpError;

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('placeBid: success', () => {
	it('returns the bid, the new live values and extended', async () => {
		const { place, scripts } = setup();
		scripts.outcome = successOutcome({ userId: 5, amount: 700, previousLeaderId: 8 });
		const res = await place();
		expect(res).toEqual({
			bid: { id: 1, auctionId: 9, amount: 700, createdAt: '2026-12-01T09:00:00.000Z', user: { id: 5, name: 'Bea', avatar: null } },
			auction: { currentPrice: 700, bidCount: 4, endsAt: new Date(ENDS_AT_MS).toISOString(), leaderId: 5 },
			extended: false,
		});
	});

	it('reports an anti-sniping extension: the new endsAt is returned, stored and broadcast', async () => {
		const { place, scripts, store, events } = setup();
		scripts.outcome = successOutcome({ extended: true });
		const res = await place();
		const extendedIso = new Date(ENDS_AT_MS + 120_000).toISOString();
		expect(res.extended).toBe(true);
		expect(res.auction.endsAt).toBe(extendedIso);
		expect(store.records[0]!.endsAt).toEqual(new Date(ENDS_AT_MS + 120_000));
		expect(events.newBids[0]!.payload.endsAt).toBe(extendedIso);
	});

	it('runs in this order: rate limit, Lua, Postgres, then the events', async () => {
		const { place, log, scripts } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		await place();
		expect(log).toEqual(['limiter', 'placeBid', 'record', 'emit:bid:new', 'emit:bid:outbid', 'push:outbid']);
	});

	it('stores the amount and the user that Lua accepted', async () => {
		const { place, store } = setup();
		await place({ auctionId: 9, userId: 5, amount: 700 });
		expect(store.records).toEqual([{ auctionId: 9, userId: 5, amount: 700, endsAt: new Date(ENDS_AT_MS), outbidUserId: null }]);
	});
});

describe('placeBid: outbid notification', () => {
	it('is saved with the bid for the previous leader and pushed after the commit', async () => {
		const { place, scripts, store, notifier } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		await place();
		expect(store.records[0]!.outbidUserId).toBe(8);
		expect(notifier.pushed.map((n) => [n.userId, n.type])).toEqual([[8, 'outbid']]);
	});

	it.each([null, 5])('none when the previous leader is %s', async (previousLeaderId) => {
		const { place, scripts, store, notifier } = setup();
		scripts.outcome = successOutcome({ userId: 5, previousLeaderId });
		await place();
		expect(store.records[0]!.outbidUserId).toBeNull();
		expect(notifier.pushed).toEqual([]);
	});

	it('a push failure is logged and the bid still succeeds', async () => {
		const { place, scripts, notifier, events } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		notifier.failFor = 8;
		await expect(place()).resolves.toMatchObject({ bid: { id: 1 } });
		expect(events.outbids).toHaveLength(1);
		expect(console.error).toHaveBeenCalled();
	});

	it('nothing is pushed when the insert is refused twice', async () => {
		const { place, scripts, store, notifier } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		store.failures = [new Error('auction not active'), new Error('auction not active')];
		await expect(place()).rejects.toThrow('auction not active');
		expect(scripts.revertCalls).toHaveLength(1);
		expect(notifier.pushed).toEqual([]);
	});
});

describe('placeBid: events', () => {
	it('bid:new goes to the auction with the bidder, the new count and the authoritative endsAt', async () => {
		const { place, events } = setup();
		await place();
		expect(events.newBids).toEqual([
			{
				auctionId: 9,
				payload: { auctionId: 9, amount: 700, bidder: { id: 5, name: 'Bea', avatar: null }, bidCount: 1, endsAt: new Date(ENDS_AT_MS).toISOString() },
			},
		]);
	});

	it('bid:outbid goes only to the previous leader', async () => {
		const { place, scripts, events } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		await place();
		expect(events.outbids).toEqual([
			{ userId: 8, payload: { auctionId: 9, title: 'Red jacket', amount: 700, bidder: { id: 5, name: 'Bea', avatar: null } } },
		]);
	});

	it('no bid:outbid for the very first bid (nobody was leading)', async () => {
		const { place, events } = setup();
		await place();
		expect(events.outbids).toEqual([]);
	});

	it('no bid:outbid when the previous leader is the bidder (cannot happen, but never notify yourself)', async () => {
		const { place, scripts, events } = setup();
		scripts.outcome = successOutcome({ userId: 5, previousLeaderId: 5 });
		await place();
		expect(events.outbids).toEqual([]);
	});

	it('a failing emit never fails the request, is logged, and the other event is still tried', async () => {
		const { place, scripts, events, log } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		events.failWith = new Error('socket down');
		await expect(place()).resolves.toMatchObject({ extended: false });
		expect(log).toContain('emit:bid:new');
		expect(log).toContain('emit:bid:outbid');
		expect(console.error).toHaveBeenCalled();
	});
});

describe('placeBid: rate limit', () => {
	it('answers 429 rate_limited with retryAfterSeconds and never runs Lua or touches Postgres', async () => {
		const { place, limiter, scripts, store, events } = setup();
		limiter.decision = { allowed: false, retryAfterSeconds: 7 };
		const err = await httpError(place());
		expect(err).toBeInstanceOf(HttpError);
		expect(err).toMatchObject({ status: 429, code: 'rate_limited', details: { retryAfterSeconds: 7 } });
		expect(scripts.placeCalls).toHaveLength(0);
		expect(store.records).toHaveLength(0);
		expect(events.newBids).toHaveLength(0);
	});

	it('counts the user that is bidding', async () => {
		const { place, limiter } = setup();
		await place({ userId: 42 });
		expect(limiter.hits).toEqual([42]);
	});

	it('counts a request that Lua then refuses (bid_too_low still uses up a hit)', async () => {
		const { place, limiter, scripts } = setup();
		scripts.outcome = { ok: false, reason: 'bid_too_low', minAmount: 800 };
		await place().catch(() => undefined);
		expect(limiter.hits).toHaveLength(1);
	});
});

describe('placeBid: refusals from the Lua script', () => {
	it.each([
		['auction_ended', 409, 'auction_ended'],
		['own_auction', 403, 'own_auction'],
		['already_leading', 409, 'already_leading'],
	] as const)('%s becomes %i %s', async (reason, status, code) => {
		const { place, scripts } = setup();
		scripts.outcome = { ok: false, reason };
		const err = await httpError(place());
		expect(err).toBeInstanceOf(HttpError);
		expect(err).toMatchObject({ status, code });
	});

	it('bid_too_low becomes 400 with details.minAmount', async () => {
		const { place, scripts } = setup();
		scripts.outcome = { ok: false, reason: 'bid_too_low', minAmount: 800 };
		expect(await httpError(place())).toMatchObject({ status: 400, code: 'bid_too_low', details: { minAmount: 800 } });
	});

	it('a refused bid writes nothing and emits nothing', async () => {
		const { place, scripts, store, events } = setup();
		scripts.outcome = { ok: false, reason: 'own_auction' };
		await place().catch(() => undefined);
		expect(store.records).toHaveLength(0);
		expect(events.newBids).toHaveLength(0);
		expect(scripts.revertCalls).toHaveLength(0);
	});

	it('missing hash and the auction exists in Postgres: 409 auction_ended', async () => {
		const { place, scripts, store } = setup();
		scripts.outcome = { ok: false, reason: 'missing' };
		store.exists = true;
		expect(await httpError(place())).toMatchObject({ status: 409, code: 'auction_ended' });
	});

	it('missing hash and no such auction in Postgres: 404 not_found', async () => {
		const { place, scripts, store } = setup();
		scripts.outcome = { ok: false, reason: 'missing' };
		store.exists = false;
		expect(await httpError(place())).toMatchObject({ status: 404, code: 'not_found' });
	});
});

describe('placeBid: Postgres fails after Lua succeeded (CEO decision 2)', () => {
	it('retries the insert once; if the retry works the request succeeds and nothing is reverted', async () => {
		const { place, store, scripts, events } = setup();
		store.failures = [new Error('connection reset')];
		await expect(place()).resolves.toMatchObject({ bid: { id: 1 } });
		expect(store.records).toHaveLength(2);
		expect(scripts.revertCalls).toHaveLength(0);
		expect(events.newBids).toHaveLength(1);
	});

	it('after two failures it reverts Redis, answers with the original error and emits nothing', async () => {
		const { place, store, scripts, events } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8, extended: true });
		const boom = new Error('disk full');
		store.failures = [new Error('first'), boom];
		const err = await place().catch((e: unknown) => e);
		expect(err).toBe(boom); // the central handler turns an unknown error into a plain 500 internal_error
		expect(store.records).toHaveLength(2);
		expect(scripts.revertCalls).toEqual([
			{
				auctionId: 9,
				ours: { currentPrice: 700, leaderId: 5, bidCount: 4, endsAt: ENDS_AT_MS + 120_000 },
				previous: { currentPrice: 500, leaderId: 8, bidCount: 3, endsAt: ENDS_AT_MS },
			},
		]);
		expect(events.newBids).toHaveLength(0);
		expect(events.outbids).toHaveLength(0);
	});

	it('does not revert before the retry has failed', async () => {
		const { place, store, log } = setup();
		store.failures = [new Error('a'), new Error('b')];
		await place().catch(() => undefined);
		expect(log).toEqual(['limiter', 'placeBid', 'record', 'record', 'revertBid']);
	});

	it('when somebody bid in between the revert does nothing (the script says so) and that is only logged', async () => {
		const { place, store, scripts } = setup();
		store.failures = [new Error('a'), new Error('b')];
		scripts.revertResult = false;
		await expect(place()).rejects.toThrow('b');
		expect(console.warn).toHaveBeenCalled();
	});

	it('a failing revert is logged and the ORIGINAL error is still the one reported', async () => {
		const { place, store, scripts } = setup();
		store.failures = [new Error('a'), new Error('original')];
		scripts.revertError = new Error('redis gone');
		await expect(place()).rejects.toThrow('original');
		expect(console.error).toHaveBeenCalled();
	});

	it('a deleted bidder is 401: reverted at once, never retried', async () => {
		const { place, store, scripts } = setup();
		store.failures = [new UserNotFoundError()];
		await expect(place()).rejects.toBeInstanceOf(UserNotFoundError);
		expect(store.records).toHaveLength(1);
		expect(scripts.revertCalls).toHaveLength(1);
	});
});
