import { beforeEach, describe, expect, it } from 'vitest';
import { PAGE_SIZE, type BidNewPayload, type PlaceBidResponse } from '@auction/shared';
import { makeStore, type AppStore } from '../../app/store';
import { testUser } from '../../test/utils';
import { loggedOut, setCredentials } from '../auth/authSlice';
import { bidPlaced, bidReceived, outbidReceived, restReceived } from './liveActions';
import { selectIsLeading, selectLiveValues, selectWasOutbid } from './liveSlice';

const T0 = '2026-12-10T10:00:00.000Z';
const LATER = '2026-12-10T10:02:00.000Z';
const ME = testUser.id;

const rest = (over: Partial<Parameters<typeof restReceived>[0][number]> = {}) => ({
	id: 7,
	currentPrice: 1500,
	bidCount: 2,
	endsAt: T0,
	leaderId: 5 as number | undefined | null,
	...over,
});

const bid = (bidCount: number, over: Partial<BidNewPayload> = {}): BidNewPayload => ({
	auctionId: 7,
	amount: 1000 + bidCount * 100,
	bidder: { id: 20 + bidCount, name: `User ${bidCount}`, avatar: null },
	bidCount,
	endsAt: T0,
	...over,
});

let store: AppStore;
const live = () => store.getState().live.auctions[7];
const seed = (over = {}, userId: number | null = null) => store.dispatch(restReceived([rest(over)], userId));
const receive = (b: BidNewPayload, userId: number | null = null, now = 1000) => store.dispatch(bidReceived(b, T0, userId, now));

function placed(bidCount: number, over: Partial<PlaceBidResponse['auction']> = {}): PlaceBidResponse {
	const amount = 1000 + bidCount * 100;
	return {
		bid: { id: 500 + bidCount, auctionId: 7, amount, createdAt: LATER, user: { id: ME, name: 'Anna', avatar: null } },
		auction: { currentPrice: amount, bidCount, endsAt: T0, leaderId: ME, ...over },
		extended: false,
	};
}

beforeEach(() => {
	localStorage.clear();
	store = makeStore();
});

describe('bid:new', () => {
	it('sets price, count, end time and the bidder as leader', () => {
		seed();
		receive(bid(3, { endsAt: LATER }));
		expect(live()?.values).toEqual({ currentPrice: 1300, bidCount: 3, endsAt: LATER, leaderId: 23 });
	});

	it('keeps the latest bids newest first, with the arrival time', () => {
		receive(bid(3));
		receive(bid(4));
		expect(live()?.lastBids.map((b) => b.bidCount)).toEqual([4, 3]);
		expect(live()?.lastBids[0]).toMatchObject({ amount: 1400, createdAt: T0, user: { name: 'User 4' } });
	});

	it('keeps at most one page of bids', () => {
		for (let n = 1; n <= PAGE_SIZE + 5; n++) receive(bid(n));
		expect(live()?.lastBids).toHaveLength(PAGE_SIZE);
		expect(live()?.lastBids[0]?.bidCount).toBe(PAGE_SIZE + 5);
	});

	it('applies a repeated bid once', () => {
		receive(bid(3));
		receive(bid(3));
		expect(live()?.lastBids).toHaveLength(1);
		expect(live()?.values?.bidCount).toBe(3);
	});

	it('an older bid arriving late is listed in order but does not move the values back', () => {
		receive(bid(4));
		receive(bid(3));
		expect(live()?.values).toMatchObject({ currentPrice: 1400, bidCount: 4, leaderId: 24 });
		expect(live()?.lastBids.map((b) => b.bidCount)).toEqual([4, 3]);
	});

	it('a bid already counted by REST data is still listed', () => {
		seed({ bidCount: 3, currentPrice: 1300 });
		receive(bid(3));
		expect(live()?.lastBids.map((b) => b.bidCount)).toEqual([3]);
	});
});

describe('my own bid (REST answer)', () => {
	it('applies the returned auction values and lists the bid', () => {
		seed();
		store.dispatch(bidPlaced(placed(3), 1000));
		expect(live()?.values).toEqual({ currentPrice: 1300, bidCount: 3, endsAt: T0, leaderId: ME });
		expect(live()?.lastBids).toMatchObject([{ id: 503, bidCount: 3, createdAt: LATER }]);
	});

	it.each(['REST first', 'socket first'])('is applied once when it also comes back as bid:new (%s)', (order) => {
		seed();
		const echo = bid(3, { bidder: { id: ME, name: 'Anna', avatar: null } });
		if (order === 'REST first') {
			store.dispatch(bidPlaced(placed(3), 1000));
			receive(echo, ME);
		} else {
			receive(echo, ME);
			store.dispatch(bidPlaced(placed(3), 1000));
		}
		expect(live()?.lastBids).toHaveLength(1);
		// the REST answer carries the real id and time
		expect(live()?.lastBids[0]).toMatchObject({ id: 503, createdAt: LATER });
		expect(live()?.values?.bidCount).toBe(3);
	});

	it('does not roll back a newer bid that arrived before the answer', () => {
		seed();
		receive(bid(4), ME);
		store.dispatch(bidPlaced(placed(3), 1000));
		expect(live()?.values).toMatchObject({ bidCount: 4, leaderId: 24 });
		expect(live()?.lastBids.map((b) => b.bidCount)).toEqual([4, 3]);
		expect(live()?.outbid).toBe(true); // my bid was already beaten when the answer arrived
	});
});

describe('REST data', () => {
	it('is stored when nothing is known yet', () => {
		seed();
		expect(live()?.values).toEqual({ currentPrice: 1500, bidCount: 2, endsAt: T0, leaderId: 5 });
	});

	it('ignores a stale refetch', () => {
		receive(bid(4));
		seed({ bidCount: 3, currentPrice: 1300, leaderId: 5 });
		expect(live()?.values).toMatchObject({ currentPrice: 1400, bidCount: 4, leaderId: 24 });
	});

	it('replaces older values', () => {
		receive(bid(3));
		seed({ bidCount: 5, currentPrice: 1900, leaderId: 8 });
		expect(live()?.values).toMatchObject({ currentPrice: 1900, bidCount: 5, leaderId: 8 });
	});

	it('from a list (no leaderId) keeps the known leader for the same bid count and forgets it for a newer one', () => {
		seed();
		seed({ leaderId: undefined });
		expect(live()?.values?.leaderId).toBe(5);
		seed({ leaderId: undefined, bidCount: 3, currentPrice: 1600 });
		expect(live()?.values?.leaderId).toBeNull();
	});
});

describe('extension', () => {
	it('is not reported for the first values or an unchanged end time', () => {
		seed();
		receive(bid(3));
		expect(live()?.extendedAt).toBeNull();
	});

	it('records when the end time moves later, and again for the next extension', () => {
		seed();
		receive(bid(3, { endsAt: LATER }), null, 5000);
		expect(live()?.extendedAt).toBe(5000);
		receive(bid(4, { endsAt: '2026-12-10T10:04:00.000Z' }), null, 9000);
		expect(live()?.extendedAt).toBe(9000);
	});

	it('is detected from my own bid too', () => {
		seed();
		store.dispatch(bidPlaced(placed(3, { endsAt: LATER }), 7000));
		expect(live()?.extendedAt).toBe(7000);
	});

	it('is not caused by the same instant written differently', () => {
		seed();
		receive(bid(3, { endsAt: '2026-12-10T10:00:00Z' }));
		expect(live()?.extendedAt).toBeNull();
	});
});

describe('outbid', () => {
	const outbid = (amount: number) => store.dispatch(outbidReceived({ auctionId: 7, title: 'Jacket', amount, bidder: { id: 9, name: 'Cleo', avatar: null } }));
	const wasOutbid = () => selectWasOutbid(store.getState(), 7);

	beforeEach(() => store.dispatch(setCredentials({ user: testUser, token: 'tok' })));

	it('is set by bid:outbid', () => {
		expect(wasOutbid()).toBe(false);
		outbid(1600);
		expect(wasOutbid()).toBe(true);
	});

	it('is set when someone else takes the lead from me', () => {
		seed({ leaderId: ME }, ME);
		receive(bid(3), ME);
		expect(wasOutbid()).toBe(true);
	});

	it('is set when a refetch shows that someone else leads now', () => {
		seed({ leaderId: ME }, ME);
		seed({ leaderId: 8, bidCount: 3, currentPrice: 1600 }, ME);
		expect(wasOutbid()).toBe(true);
	});

	it('is not set when the lead moves between other people', () => {
		seed({ leaderId: 5 }, ME);
		receive(bid(3), ME);
		expect(wasOutbid()).toBe(false);
	});

	it('is cleared when I lead again', () => {
		seed({ leaderId: ME }, ME);
		receive(bid(3), ME);
		store.dispatch(bidPlaced(placed(4), 1000));
		expect(wasOutbid()).toBe(false);
	});

	it('ignores a late bid:outbid that is older than my new bid', () => {
		seed();
		store.dispatch(bidPlaced(placed(5), 1000));
		outbid(1300);
		expect(wasOutbid()).toBe(false);
	});

	it('is forgotten when the user changes', () => {
		outbid(1600);
		store.dispatch(loggedOut());
		expect(wasOutbid()).toBe(false);
		outbid(1600);
		store.dispatch(setCredentials({ user: { ...testUser, id: 99 }, token: 'other' }));
		expect(wasOutbid()).toBe(false);
	});
});

describe('selectors', () => {
	const fallback = { id: 7, currentPrice: 1500, bidCount: 2, endsAt: T0, leaderId: 5 };

	it('fall back to the REST values while nothing newer is known', () => {
		expect(selectLiveValues(store.getState(), fallback)).toBe(fallback);
	});

	it('prefer live values', () => {
		receive(bid(3));
		expect(selectLiveValues(store.getState(), fallback)).toMatchObject({ currentPrice: 1300, bidCount: 3, leaderId: 23 });
	});

	it('use REST data that is newer than the live values', () => {
		receive(bid(1));
		expect(selectLiveValues(store.getState(), fallback)).toBe(fallback);
	});

	it('return the same object on every call', () => {
		receive(bid(3));
		expect(selectLiveValues(store.getState(), fallback)).toBe(selectLiveValues(store.getState(), fallback));
	});

	it('isLeading', () => {
		expect(selectIsLeading(store.getState(), 7, ME)).toBe(false);
		store.dispatch(bidPlaced(placed(3), 1000));
		expect(selectIsLeading(store.getState(), 7, ME)).toBe(true);
		expect(selectIsLeading(store.getState(), 7, 99)).toBe(false);
		expect(selectIsLeading(store.getState(), 7, undefined)).toBe(false);
	});
});
