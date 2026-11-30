import { afterEach, describe, expect, it, vi } from 'vitest';
import { clockReducer, syncClock } from './timeSlice';

afterEach(() => vi.useRealTimers());

describe('clock offset', () => {
	it('defaults to 0', () => {
		expect(clockReducer(undefined, { type: 'init' })).toEqual({ offset: 0 });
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
		const before = { offset: 1234 };
		expect(clockReducer(before, syncClock('nonsense'))).toEqual(before);
	});
});
