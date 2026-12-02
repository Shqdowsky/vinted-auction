import { SOCKET_EVENTS } from '@auction/shared';
import type { JoinAck, LeaveAck } from '@auction/shared';
import type { LiveService } from '../services/live.service';
import type { EventHandler, SocketContext } from '../types';
import { parseRoomPayload } from '../utils/roomPayload';
import { auctionRoom, countAuctionRooms } from '../utils/rooms';
import { createSerialQueue } from '../utils/serialQueue';
import { withAck } from './utils';

export interface RoomHandlers {
	join: EventHandler;
	leave: EventHandler;
}

/** `auction:join` and `auction:leave`: read the untrusted payload, ask the service, join or leave the room. */
export function createRoomHandlers(service: LiveService): RoomHandlers {
	// Join and leave of one socket share a queue: both change its rooms, which the room limit counts.
	const inOrder = createSerialQueue<SocketContext['socket']>();
	const queued =
		(handler: EventHandler): EventHandler =>
		(ctx, payload, ack) =>
			inOrder(ctx.socket, () => handler(ctx, payload, ack));

	return {
		join: queued(
			withAck(SOCKET_EVENTS.auctionJoin, async ({ socket }: SocketContext, payload): Promise<JoinAck> => {
				const parsed = parseRoomPayload(payload);
				if (parsed.kind === 'malformed') return { ok: false, error: 'validation_error' };
				if (parsed.kind === 'not_found') return { ok: false, error: 'not_found' };
				const room = auctionRoom(parsed.auctionId);
				const result = await service.join({
					auctionId: parsed.auctionId,
					alreadyJoined: socket.rooms.has(room),
					roomCount: countAuctionRooms(socket.rooms),
				});
				if (result.ok) await socket.join(room);
				return result;
			}),
		),

		leave: queued(
			withAck(SOCKET_EVENTS.auctionLeave, async ({ socket }: SocketContext, payload): Promise<LeaveAck> => {
				const parsed = parseRoomPayload(payload);
				if (parsed.kind === 'malformed') return { ok: false, error: 'validation_error' };
				// Leaving a room you are not in (or one that does not exist) is fine: the end state is the same.
				if (parsed.kind === 'ok') await socket.leave(auctionRoom(parsed.auctionId));
				return { ok: true };
			}),
		),
	};
}
