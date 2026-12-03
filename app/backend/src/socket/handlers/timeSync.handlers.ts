import type { Socket } from 'socket.io';
import { emitTimeSync } from '../emitters';
import type { LiveService } from '../services/live.service';

export interface TimeSyncHandlers {
	/** A new socket gets the server clock at once instead of waiting for the next broadcast. */
	sendOnConnect(socket: Socket): void;
}

export function createTimeSyncHandlers(service: LiveService): TimeSyncHandlers {
	return {
		sendOnConnect: (socket) => emitTimeSync(socket, service.serverTime()),
	};
}
