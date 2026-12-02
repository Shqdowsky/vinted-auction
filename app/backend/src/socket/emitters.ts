import { AUCTION_ROOM_PREFIX, SOCKET_EVENTS, USER_ROOM_PREFIX } from '@auction/shared';
import type { TimeSyncPayload } from '@auction/shared';
import type { Server } from 'socket.io';
import type { LiveEvents } from '../bids/types';

/** `time:sync` to one socket, or to everyone when `target` is the server. */
export function emitTimeSync(target: { emit(event: string, payload: TimeSyncPayload): unknown }, serverTime: string): void {
	target.emit(SOCKET_EVENTS.timeSync, { serverTime });
}

/** The Socket.IO side of the `LiveEvents` port that the bids service emits through. */
export function createSocketLiveEvents(io: Pick<Server, 'to'>): LiveEvents {
	return {
		bidNew: (auctionId, payload) => {
			io.to(`${AUCTION_ROOM_PREFIX}${auctionId}`).emit(SOCKET_EVENTS.bidNew, payload);
		},
		bidOutbid: (userId, payload) => {
			io.to(`${USER_ROOM_PREFIX}${userId}`).emit(SOCKET_EVENTS.bidOutbid, payload);
		},
	};
}
