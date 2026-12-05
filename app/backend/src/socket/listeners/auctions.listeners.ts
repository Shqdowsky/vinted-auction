import { SOCKET_EVENTS } from '@auction/shared';
import type { RoomHandlers } from '../handlers/rooms.handlers';
import type { SocketContext } from '../types';

/** Bindings only: one `socket.on` per event name, each pointing at a handler. */
export function registerAuctionListeners(ctx: SocketContext, handlers: RoomHandlers): void {
	ctx.socket.on(SOCKET_EVENTS.auctionJoin, (payload: unknown, ack?: unknown) => handlers.join(ctx, payload, ack));
	ctx.socket.on(SOCKET_EVENTS.auctionLeave, (payload: unknown, ack?: unknown) => handlers.leave(ctx, payload, ack));
}
