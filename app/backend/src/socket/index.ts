import type { Server as HttpServer } from 'node:http';
import { TIME_SYNC_INTERVAL_SECONDS } from '@auction/shared';
import { Server } from 'socket.io';
import { createSocketLiveEvents, emitTimeSync } from './emitters';
import type { SocketEvents } from './emitters';
import { setupAuctionsNamespace } from './namespaces/auctions';
import { createLiveService } from './services/live.service';
import type { LiveServiceDeps } from './services/live.service';

export interface LiveServerDeps extends LiveServiceDeps {
	/** Same origin as the REST API (api.md section 0). */
	corsOrigin: string;
	/** Tests shorten it; the contract value is 30 s. */
	timeSyncIntervalMs?: number;
}

export interface LiveServer {
	io: Server;
	/** What the feature services emit through. */
	events: SocketEvents;
	/** Stops the time:sync timer, disconnects every client and closes the HTTP server. Safe to call twice. */
	close(): Promise<void>;
}

/** Creates Socket.IO on an existing HTTP server, sets up the namespace and the server-wide timer. */
export function createLiveServer(httpServer: HttpServer, deps: LiveServerDeps): LiveServer {
	const { corsOrigin, timeSyncIntervalMs = TIME_SYNC_INTERVAL_SECONDS * 1000, ...serviceDeps } = deps;
	const service = createLiveService(serviceDeps);

	const io = new Server(httpServer, {
		cors: { origin: corsOrigin },
		serveClient: false,
		// Payloads here are a few bytes; a small cap stops a client from making the server buffer megabytes.
		maxHttpBufferSize: 16 * 1024,
	});

	setupAuctionsNamespace(io.of('/'), service);

	// One timer for the whole server (not one per socket); unref so it never keeps the process alive by itself.
	const timer = setInterval(() => emitTimeSync(io, service.serverTime()), timeSyncIntervalMs);
	timer.unref();

	let closing: Promise<void> | undefined;
	return {
		io,
		events: createSocketLiveEvents(io),
		close() {
			closing ??= new Promise<void>((resolve) => {
				clearInterval(timer);
				// io.close also closes the HTTP server; its callback gets an error if that is already closed, which is fine.
				void io.close(() => resolve());
			});
			return closing;
		},
	};
}
