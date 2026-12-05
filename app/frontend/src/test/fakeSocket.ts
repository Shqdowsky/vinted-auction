import { vi } from 'vitest';

type Handler = (...args: unknown[]) => void;

export interface SentEvent {
	event: string;
	payload: unknown;
	ack?: (response: unknown) => void;
}

/**
 * Stands in for the socket.io-client socket: nothing touches the network. `connect()` only records the call;
 * the test decides when the server answers (`open()`, `server()`, `drop()`).
 * Use with `vi.mock('socket.io-client', () => import('<path>/test/fakeSocket'))`.
 */
export class FakeSocket {
	connected = false;
	auth: unknown;
	sent: SentEvent[] = [];
	connectCalls = 0;
	disconnectCalls = 0;
	private handlers = new Map<string, Handler[]>();

	constructor(
		readonly url: string,
		options: { auth?: unknown } = {},
	) {
		this.auth = options.auth;
	}

	on(event: string, handler: Handler) {
		this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
		return this;
	}

	/** Only the "remove everything" form is needed. */
	off() {
		this.handlers.clear();
		return this;
	}

	emit(event: string, payload: unknown, ack?: (response: unknown) => void) {
		this.sent.push({ event, payload, ack });
		return this;
	}

	connect() {
		this.connectCalls += 1;
		return this;
	}

	disconnect() {
		this.disconnectCalls += 1;
		this.connected = false;
		return this;
	}

	listenerCount(event?: string): number {
		if (event) return this.handlers.get(event)?.length ?? 0;
		return [...this.handlers.values()].reduce((sum, list) => sum + list.length, 0);
	}

	/** An event arriving from the server. */
	server(event: string, ...args: unknown[]) {
		for (const handler of this.handlers.get(event) ?? []) handler(...args);
	}

	/** The connection succeeds. */
	open() {
		this.connected = true;
		this.server('connect');
	}

	/** The connection is lost. */
	drop() {
		this.connected = false;
		this.server('disconnect', 'transport close');
	}

	/** Auction ids sent with one client event, in order. */
	roomsSent(event: string): number[] {
		return this.sent.filter((s) => s.event === event).map((s) => (s.payload as { auctionId: number }).auctionId);
	}
}

export const sockets: FakeSocket[] = [];

export const io = vi.fn((url: string, options?: { auth?: unknown }) => {
	const socket = new FakeSocket(url, options);
	sockets.push(socket);
	return socket;
});

export function lastSocket(): FakeSocket {
	const socket = sockets[sockets.length - 1];
	if (!socket) throw new Error('no socket was created');
	return socket;
}

export function resetSockets() {
	sockets.length = 0;
	io.mockClear();
}
