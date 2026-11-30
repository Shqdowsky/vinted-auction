import { afterEach, describe, expect, it, vi } from 'vitest';
import { clockReducer, syncClock, syncClockApprox } from './timeSlice';

afterEach(() => vi.useRealTimers());

describe('clock offset', () => {
	it('defaults to 0', () => {
		expect(clockReducer(undefined, { type: 'init' })).toEqual({ offset: 0, exact: false });
	});

	it('is serverTime minus the browser clock at arrival (browser behind)', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-30T11:55:00.000Z'));
		const state = clockReducer(undefined, syncClock('2026-11-30T12:00:00.000Z'));
		expect(state.offset).toBe(5 * 60_000);
	});

	it('is negative when the browser clock is ahead', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-30T12:05:00.000Z'));
		const state = clockReducer(undefined, syncClock('2026-11-30T12:00:00.000Z'));
		expect(state.offset).toBe(-5 * 60_000);
	});

	it('ignores an invalid serverTime', () => {
		const before = { offset: 1234, exact: false };
		expect(clockReducer(before, syncClock('nonsense'))).toEqual(before);
	});
});

describe('approximate clock offset from the HTTP Date header', () => {
	afterEach(() => vi.useRealTimers());

	it('sets the offset from an HTTP-date when no exact serverTime is known yet', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-30T12:05:00.000Z'));
		const state = clockReducer(undefined, syncClockApprox('Mon, 30 Nov 2026 12:00:00 GMT'));
		expect(state).toEqual({ offset: -5 * 60_000, exact: false });
	});

	it('never overrides an exact serverTime offset', () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-11-30T12:00:00.000Z'));
		const exact = clockReducer(undefined, syncClock('2026-11-30T12:00:00.250Z'));
		expect(exact).toEqual({ offset: 250, exact: true });
		vi.setSystemTime(new Date('2026-11-30T12:10:00.000Z'));
		expect(clockReducer(exact, syncClockApprox('Mon, 30 Nov 2026 12:00:00 GMT'))).toEqual(exact);
	});

	it('ignores an invalid header', () => {
		const before = { offset: 0, exact: false };
		expect(clockReducer(before, syncClockApprox('garbage'))).toEqual(before);
	});
});
