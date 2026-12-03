import type { Socket } from 'socket.io';

/** What every event handler gets besides the client's own arguments. */
export interface SocketContext {
	socket: Socket;
}

/** A client's `(payload, ack)` event callback with its context; payload and ack are untrusted. */
export type EventHandler = (ctx: SocketContext, payload: unknown, ack?: unknown) => Promise<void>;

/** Does this auction exist (live in Redis or stored in Postgres)? Ended auctions can still be watched. */
export interface AuctionLookup {
	exists(auctionId: number): Promise<boolean>;
}

export type HandshakeResult = { ok: true; userId: number | null } | { ok: false };
