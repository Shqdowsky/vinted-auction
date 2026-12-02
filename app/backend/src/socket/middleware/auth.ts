import type { Socket } from 'socket.io';
import type { LiveService } from '../services/live.service';

export type SocketMiddleware = (socket: Socket, next: (err?: Error) => void) => void;

/** Runs on the handshake, before the connection exists, and stores who the socket is in `socket.data.userId`. */
export function createAuthMiddleware(service: LiveService): SocketMiddleware {
	return (socket, next) => {
		const result = service.authenticate((socket.handshake.auth as { token?: unknown } | undefined)?.token);
		if (!result.ok) {
			next(new Error('unauthorized')); // the client sees connect_error with this message
			return;
		}
		socket.data.userId = result.userId;
		next();
	};
}
