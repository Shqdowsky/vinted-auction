import { afterEach, describe, expect, it, vi } from 'vitest';
import { withAck } from './utils';

afterEach(() => {
	vi.restoreAllMocks();
});

describe('withAck', () => {
	it('acks with what the handler returns, passing it the context and payload', async () => {
		const ack = vi.fn();
		const handler = withAck('demo', async (ctx: { n: number }, payload) => ({ ok: true as const, seen: [ctx.n, payload] }));

		await handler({ n: 1 }, 'data', ack);

		expect(ack).toHaveBeenCalledTimes(1);
		expect(ack).toHaveBeenCalledWith({ ok: true, seen: [1, 'data'] });
	});

	it('acks internal_error without leaking the cause, and logs it with the event name', async () => {
		const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const failure = new Error('connection string: secret');
		const ack = vi.fn();
		const handler = withAck('demo', async () => {
			throw failure;
		});

		await handler({}, {}, ack);

		expect(ack).toHaveBeenCalledTimes(1);
		expect(ack).toHaveBeenCalledWith({ ok: false, error: 'internal_error' });
		expect(log).toHaveBeenCalledWith('demo failed:', failure);
	});

	it('does not throw when the client sent no ack callback', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => undefined);
		const ok = withAck('demo', async () => ({ ok: true }));
		const bad = withAck('demo', async () => {
			throw new Error('boom');
		});

		await expect(ok({}, {}, undefined)).resolves.toBeUndefined();
		await expect(bad({}, {}, 'not a function')).resolves.toBeUndefined();
	});
});
