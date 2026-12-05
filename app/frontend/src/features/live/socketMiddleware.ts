import type { Middleware } from '@reduxjs/toolkit';
import { io, type Socket } from 'socket.io-client';
import { SOCKET_EVENTS, type AuctionEndedPayload, type BidNewPayload, type BidOutbidPayload, type JoinAck, type TimeSyncPayload } from '@auction/shared';
import { api } from '../../lib/api';
import { API_URL } from '../../lib/config';
import { loggedOut, type AuthState } from '../auth/authSlice';
import { syncClock, type ClockState } from '../time/timeSlice';
import { auctionEnded, bidReceived, liveJoin, liveLeave, liveStart, liveStop, outbidReceived, roomJoined, roomJoinFailed, roomReleased } from './liveActions';

interface SocketState {
	auth: AuthState;
	clock: ClockState;
}

/** No token means an anonymous socket (api.md section 7). */
const handshakeAuth = (token: string | null) => (token ? { token } : {});

/**
 * Owns the one socket.io connection of the app. Components say which auction rooms they want (`liveJoin` /
 * `liveLeave`, counted, so two of them can watch the same auction); the wanted rooms are joined on every connect.
 * Nothing is emitted while disconnected: socket.io would buffer it and send it a second time after the connect.
 */
export const socketMiddleware: Middleware<object, SocketState> = (store) => {
	let socket: Socket | null = null;
	let token: string | null = null;
	const rooms = new Map<number, number>();

	function join(auctionId: number) {
		socket?.emit(SOCKET_EVENTS.auctionJoin, { auctionId }, (ack: JoinAck) => {
			if (!rooms.has(auctionId)) return;
			store.dispatch(ack.ok ? roomJoined(auctionId) : roomJoinFailed({ auctionId, error: ack.error }));
		});
	}

	const refreshNotifications = () => store.dispatch(api.util.invalidateTags(['Notifications']));

	function start() {
		token = store.getState().auth.token;
		socket = io(API_URL, { auth: handshakeAuth(token) });
		socket.on('connect', () => {
			// Also after a reconnect or a login: notifications may have been sent while nobody was listening.
			if (token !== null) refreshNotifications();
			for (const auctionId of rooms.keys()) join(auctionId);
		});
		socket.on('connect_error', (error: Error) => {
			// A rejected token ends the session; the token change then reconnects anonymously.
			if (error.message === 'unauthorized' && token !== null) store.dispatch(loggedOut());
		});
		socket.on(SOCKET_EVENTS.timeSync, ({ serverTime }: TimeSyncPayload) => {
			store.dispatch(syncClock(serverTime));
		});
		socket.on(SOCKET_EVENTS.bidNew, (bid: BidNewPayload) => {
			const { auth, clock } = store.getState();
			store.dispatch(bidReceived(bid, new Date(Date.now() + clock.offset).toISOString(), auth.user?.id ?? null));
		});
		// The payload is not copied anywhere: the list is fetched again with the current user's token.
		socket.on(SOCKET_EVENTS.notificationNew, refreshNotifications);
		socket.on(SOCKET_EVENTS.auctionEnded, (payload: AuctionEndedPayload) => {
			store.dispatch(auctionEnded(payload));
		});
		socket.on(SOCKET_EVENTS.bidOutbid, (payload: BidOutbidPayload) => {
			store.dispatch(outbidReceived(payload));
		});
	}

	function stop() {
		socket?.off();
		socket?.disconnect();
		socket = null;
	}

	return (next) => (action) => {
		const result = next(action);

		if (liveStart.match(action)) {
			if (!socket) start();
		} else if (liveStop.match(action)) {
			stop();
		} else if (liveJoin.match(action)) {
			const watchers = rooms.get(action.payload) ?? 0;
			rooms.set(action.payload, watchers + 1);
			if (watchers === 0 && socket?.connected) join(action.payload);
		} else if (liveLeave.match(action)) {
			const watchers = rooms.get(action.payload);
			if (watchers === undefined) return result;
			if (watchers > 1) {
				rooms.set(action.payload, watchers - 1);
				return result;
			}
			rooms.delete(action.payload);
			if (socket?.connected) socket.emit(SOCKET_EVENTS.auctionLeave, { auctionId: action.payload });
			store.dispatch(roomReleased(action.payload));
		}

		if (socket && store.getState().auth.token !== token) {
			token = store.getState().auth.token;
			socket.auth = handshakeAuth(token);
			socket.disconnect().connect();
		}
		return result;
	};
};
