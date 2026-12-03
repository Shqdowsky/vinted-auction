import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS, type BidNewPayload, type BidOutbidPayload } from '@auction/shared';
import { makeStore } from '../../app/store';
import { API_URL } from '../../lib/config';
import { io, lastSocket, resetSockets, sockets } from '../../test/fakeSocket';
import { testUser } from '../../test/utils';
import { loggedOut, setCredentials } from '../auth/authSlice';
import { liveJoin, liveLeave, liveStart, liveStop } from './liveActions';

vi.mock('socket.io-client', () => import('../../test/fakeSocket'));

const { auctionJoin, auctionLeave, timeSync, bidNew, bidOutbid } = SOCKET_EVENTS;

function setup(opts: { token?: string } = {}) {
	const store = makeStore();
	if (opts.token) store.dispatch(setCredentials({ user: testUser, token: opts.token }));
	return { store };
}

const bid: BidNewPayload = { auctionId: 7, amount: 1600, bidder: { id: 9, name: 'Cleo', avatar: null }, bidCount: 3, endsAt: '2026-12-10T10:00:00.000Z' };
const outbid: BidOutbidPayload = { auctionId: 7, title: 'Jacket', amount: 1600, bidder: bid.bidder };

beforeEach(() => {
	localStorage.clear();
	resetSockets();
});

describe('connection', () => {
	it('does not connect before liveStart', () => {
		const { store } = setup();
		store.dispatch(liveJoin(7));
		expect(io).not.toHaveBeenCalled();
	});

	it('connects to API_URL anonymously without a token', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		expect(io).toHaveBeenCalledWith(API_URL, { auth: {} });
	});

	it('connects with the token from authSlice', () => {
		const { store } = setup({ token: 'tok' });
		store.dispatch(liveStart());
		expect(io).toHaveBeenCalledWith(API_URL, { auth: { token: 'tok' } });
	});

	it('keeps one socket however often it is started', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		store.dispatch(liveStart());
		expect(sockets).toHaveLength(1);
	});

	it('reconnects the same socket with the new token on login and logout', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		const socket = lastSocket();
		socket.open();

		store.dispatch(setCredentials({ user: testUser, token: 'one' }));
		expect(socket.auth).toEqual({ token: 'one' });
		expect(socket.disconnectCalls).toBe(1);
		expect(socket.connectCalls).toBe(1);

		store.dispatch(loggedOut());
		expect(socket.auth).toEqual({});
		expect(socket.disconnectCalls).toBe(2);
		expect(socket.connectCalls).toBe(2);
		expect(sockets).toHaveLength(1);
	});

	it('does not reconnect when the token stays the same', () => {
		const { store } = setup({ token: 'tok' });
		store.dispatch(liveStart());
		store.dispatch(setCredentials({ user: { ...testUser, name: 'Ann' }, token: 'tok' }));
		store.dispatch(liveJoin(7));
		expect(lastSocket().disconnectCalls).toBe(0);
	});
});

describe('rooms', () => {
	it('sends auction:join and auction:leave while connected', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().open();
		store.dispatch(liveJoin(7));
		store.dispatch(liveLeave(7));
		expect(lastSocket().sent.map((s) => [s.event, s.payload])).toEqual([
			[auctionJoin, { auctionId: 7 }],
			[auctionLeave, { auctionId: 7 }],
		]);
	});

	it('joins rooms wanted before the connection once it opens, without buffering duplicates', () => {
		const { store } = setup();
		store.dispatch(liveJoin(7));
		store.dispatch(liveStart());
		store.dispatch(liveJoin(8));
		expect(lastSocket().sent).toEqual([]);
		lastSocket().open();
		expect(lastSocket().roomsSent(auctionJoin)).toEqual([7, 8]);
	});

	it('joins every wanted room again after a reconnect, but not rooms that were left', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		const socket = lastSocket();
		socket.open();
		store.dispatch(liveJoin(7));
		store.dispatch(liveJoin(8));
		store.dispatch(liveLeave(8));
		socket.drop();
		socket.sent = [];
		socket.open();
		expect(socket.roomsSent(auctionJoin)).toEqual([7]);
	});

	it('rejoins after the reconnect caused by a token change', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		const socket = lastSocket();
		socket.open();
		store.dispatch(liveJoin(7));
		store.dispatch(setCredentials({ user: testUser, token: 'one' }));
		socket.open();
		expect(socket.roomsSent(auctionJoin)).toEqual([7, 7]);
	});

	it('leaves only when the last component interested in a room is gone', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().open();
		store.dispatch(liveJoin(7));
		store.dispatch(liveJoin(7));
		store.dispatch(liveLeave(7));
		expect(lastSocket().roomsSent(auctionJoin)).toEqual([7]);
		expect(lastSocket().roomsSent(auctionLeave)).toEqual([]);
		store.dispatch(liveLeave(7));
		store.dispatch(liveLeave(7)); // one too many: ignored
		expect(lastSocket().roomsSent(auctionLeave)).toEqual([7]);
	});

	it.each(['too_many_rooms', 'not_found'] as const)('stores a %s ack without throwing', (error) => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().open();
		store.dispatch(liveJoin(7));
		expect(() => lastSocket().sent[0]?.ack?.({ ok: false, error })).not.toThrow();
		expect(store.getState().live.roomErrors[7]).toBe(error);
		lastSocket().sent[0]?.ack?.({ ok: true, serverTime: new Date().toISOString() });
		expect(store.getState().live.roomErrors[7]).toBeUndefined();
	});

	it('forgets the stored error when the room is left, and ignores a late ack', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().open();
		store.dispatch(liveJoin(7));
		const ack = lastSocket().sent[0]?.ack;
		ack?.({ ok: false, error: 'not_found' });
		store.dispatch(liveLeave(7));
		expect(store.getState().live.roomErrors[7]).toBeUndefined();
		ack?.({ ok: false, error: 'not_found' });
		expect(store.getState().live.roomErrors[7]).toBeUndefined();
	});
});

describe('server events', () => {
	it('time:sync updates the clock offset', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().server(timeSync, { serverTime: new Date(Date.now() + 5 * 60_000).toISOString() });
		expect(store.getState().clock.offset).toBeGreaterThan(5 * 60_000 - 1000);
		expect(store.getState().clock.exact).toBe(true);
	});

	it('bid:new reaches the live slice', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		lastSocket().server(bidNew, bid);
		expect(store.getState().live.auctions[7]?.values).toEqual({ currentPrice: 1600, bidCount: 3, endsAt: bid.endsAt, leaderId: 9 });
	});

	it('bid:outbid reaches the live slice', () => {
		const { store } = setup({ token: 'tok' });
		store.dispatch(liveStart());
		lastSocket().server(bidOutbid, outbid);
		expect(store.getState().live.auctions[7]?.outbid).toBe(true);
	});

	it('unauthorized connect error clears the session and reconnects anonymously', () => {
		const { store } = setup({ token: 'bad' });
		store.dispatch(liveStart());
		const socket = lastSocket();
		socket.server('connect_error', new Error('unauthorized'));
		expect(store.getState().auth.token).toBeNull();
		expect(socket.auth).toEqual({});
		expect(socket.connectCalls).toBe(1);
	});

	it('other connect errors keep the session', () => {
		const { store } = setup({ token: 'tok' });
		store.dispatch(liveStart());
		lastSocket().server('connect_error', new Error('xhr poll error'));
		expect(store.getState().auth.token).toBe('tok');
		expect(lastSocket().connectCalls).toBe(0);
	});

	it('removes every handler on liveStop and does not duplicate them after a restart', () => {
		const { store } = setup();
		store.dispatch(liveStart());
		const first = lastSocket();
		const handlers = first.listenerCount();
		expect(first.listenerCount(bidNew)).toBe(1);
		store.dispatch(setCredentials({ user: testUser, token: 'one' }));
		expect(first.listenerCount()).toBe(handlers);

		store.dispatch(liveStop());
		expect(first.listenerCount()).toBe(0);
		expect(first.connected).toBe(false);
		store.dispatch(loggedOut());
		expect(first.connectCalls).toBe(1); // only the earlier token change

		store.dispatch(liveStart());
		expect(lastSocket().listenerCount()).toBe(handlers);
	});
});
