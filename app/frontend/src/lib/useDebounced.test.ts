import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDebounced } from './useDebounced';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('useDebounced', () => {
	it('returns the initial value immediately', () => {
		const { result } = renderHook(() => useDebounced('a', 300));
		expect(result.current).toBe('a');
	});

	it('only updates after the delay with no further changes', () => {
		const { result, rerender } = renderHook(({ v }) => useDebounced(v, 300), { initialProps: { v: 'a' } });
		rerender({ v: 'ab' });
		act(() => void vi.advanceTimersByTime(299));
		expect(result.current).toBe('a');
		rerender({ v: 'abc' }); // restarts the timer
		act(() => void vi.advanceTimersByTime(299));
		expect(result.current).toBe('a');
		act(() => void vi.advanceTimersByTime(1));
		expect(result.current).toBe('abc');
	});

	it('clears the pending timer on unmount', () => {
		const { rerender, unmount } = renderHook(({ v }) => useDebounced(v, 300), { initialProps: { v: 'a' } });
		rerender({ v: 'b' });
		expect(vi.getTimerCount()).toBe(1);
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});
