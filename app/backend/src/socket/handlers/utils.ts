import { safeAck } from '../utils/ack';

/**
 * The one place for try/catch and acks. The wrapped handler only returns its answer; a thrown error is logged
 * here and the client gets a bare `internal_error`, so no internals ever reach the socket.
 */
export const withAck =
	<C, R>(event: string, fn: (ctx: C, payload: unknown) => Promise<R>) =>
	async (ctx: C, payload: unknown, ack?: unknown): Promise<void> => {
		const reply = safeAck<R | { ok: false; error: 'internal_error' }>(ack);
		try {
			reply(await fn(ctx, payload));
		} catch (err) {
			console.error(`${event} failed:`, err);
			reply({ ok: false, error: 'internal_error' });
		}
	};
