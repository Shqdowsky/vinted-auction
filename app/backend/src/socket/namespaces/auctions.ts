import { USER_ROOM_PREFIX } from '@auction/shared';
import type { Namespace } from 'socket.io';
import { createRoomHandlers } from '../handlers/rooms.handlers';
import { createTimeSyncHandlers } from '../handlers/timeSync.handlers';
import { registerAuctionListeners } from '../listeners/auctions.listeners';
import { createAuthMiddleware } from '../middleware/auth';
import type { LiveService } from '../services/live.service';

/** Connection setup for the auction events. api.md uses the default namespace "/". */
export function setupAuctionsNamespace(nsp: Namespace, service: LiveService): void {
	const rooms = createRoomHandlers(service);
	const timeSync = createTimeSyncHandlers(service);

	nsp.use(createAuthMiddleware(service));
	nsp.on('connection', (socket) => {
		const userId = socket.data.userId as number | null;
		// Private events (bid:outbid, later notification:new) go to this room; anonymous sockets get none.
		if (userId !== null) void socket.join(`${USER_ROOM_PREFIX}${userId}`);
		timeSync.sendOnConnect(socket);
		registerAuctionListeners({ socket }, rooms);
	});
}
