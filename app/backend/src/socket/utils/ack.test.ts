import { describe, expect, it, vi } from 'vitest';
import { safeAck } from './ack';

describe('safeAck', () => {
	it('calls a real ack callback with the reply', () => {
		const fn = vi.fn();
		safeAck<{ ok: boolean }>(fn)({ ok: true });
		expect(fn).toHaveBeenCalledWith({ ok: true });
	});

	it.each([[undefined], [null], ['ack'], [42], [{}]])('does nothing, and never throws, when the client sent %j instead of a callback', (notAFunction) => {
		expect(() => safeAck(notAFunction)({ ok: true })).not.toThrow();
	});
});
