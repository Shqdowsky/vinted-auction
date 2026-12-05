import { AUCTION_ROOM_PREFIX, SOCKET_EVENTS, USER_ROOM_PREFIX } from '@auction/shared';
import type { TimeSyncPayload } from '@auction/shared';
import type { Server } from 'socket.io';
import type { LiveEvents } from '../bids/types';
import type { EndingEvents } from '../ending/types';
import type { NotificationEvents } from '../notifications/types';

/** `time:sync` to one socket, or to everyone when `target` is the server. */
export function emitTimeSync(target: { emit(event: string, payload: TimeSyncPayload): unknown }, serverTime: string): void {
	target.emit(SOCKET_EVENTS.timeSync, { serverTime });
}

/** Every server-initiated event of the features: bids, ending auctions and notifications. */
export type SocketEvents = LiveEvents & EndingEvents & NotificationEvents;

/** The Socket.IO side of the event ports that the services emit through. */
export function createSocketLiveEvents(io: Pick<Server, 'to'>): SocketEvents {
	return {
		auctionEnded: (auctionId, payload) => {
			io.to(`${AUCTION_ROOM_PREFIX}${auctionId}`).emit(SOCKET_EVENTS.auctionEnded, payload);
		},
		notificationNew: (userId, payload) => {
			io.to(`${USER_ROOM_PREFIX}${userId}`).emit(SOCKET_EVENTS.notificationNew, payload);
		},
		bidNew: (auctionId, payload) => {
			io.to(`${AUCTION_ROOM_PREFIX}${auctionId}`).emit(SOCKET_EVENTS.bidNew, payload);
		},
		bidOutbid: (userId, payload) => {
			io.to(`${USER_ROOM_PREFIX}${userId}`).emit(SOCKET_EVENTS.bidOutbid, payload);
		},
	};
}
