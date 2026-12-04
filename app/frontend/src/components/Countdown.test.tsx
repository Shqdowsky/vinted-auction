import { act, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeStore } from '../app/store';
import { syncClock } from '../features/time/timeSlice';
import { formatDate } from '../lib/format';
import { Countdown, formatRemaining } from './Countdown';

const NOW = new Date('2026-11-30T12:00:00.000Z');
const at = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

function setup(endsAt: string, store = makeStore()) {
	return { store, ...render(<Provider store={store}><Countdown endsAt={endsAt} /></Provider>) };
}

beforeEach(() => {
	localStorage.clear();
	vi.useFakeTimers();
	vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('formatRemaining', () => {
	it.each([
		[3 * 86_400_000 + 4 * 3_600_000 + 59_000, '3d 4h'],
		[2 * 3_600_000 + 5 * 60_000 + 30_000, '2h 5m'],
		[4 * 60_000 + 9_000, '4m 9s'],
		[42_000, '42s'],
		[999, '0s'],
		[0, 'Ending…'],
		[-5000, 'Ending…'],
	])('%i ms -> %s', (ms, expected) => {
		expect(formatRemaining(ms)).toBe(expected);
	});
});

describe('Countdown', () => {
	it('counts down every second', () => {
		setup(at(10_000));
		expect(screen.getByText('10s')).toBeInTheDocument();
		act(() => void vi.advanceTimersByTime(3000));
		expect(screen.getByText('7s')).toBeInTheDocument();
	});

	it('stops at zero and shows Ending…, never negative', () => {
		setup(at(2000));
		act(() => void vi.advanceTimersByTime(5000));
		expect(screen.getByText('Ending…')).toBeInTheDocument();
		expect(screen.queryByText(/-/)).toBeNull();
	});

	it('shows Ending… when endsAt is already in the past', () => {
		setup(at(-60_000));
		expect(screen.getByText('Ending…')).toBeInTheDocument();
	});

	it('applies the offset when the browser clock is 5 minutes ahead', () => {
		const store = makeStore();
		vi.setSystemTime(new Date(NOW.getTime() + 5 * 60_000));
		store.dispatch(syncClock(NOW.toISOString()));
		// server time is NOW (+0 s elapsed); auction ends 10 minutes after server NOW
		setup(at(10 * 60_000), store);
		expect(screen.getByText('10m 0s')).toBeInTheDocument();
	});

	it('applies the offset when the browser clock is 5 minutes behind', () => {
		const store = makeStore();
		vi.setSystemTime(new Date(NOW.getTime() - 5 * 60_000));
		store.dispatch(syncClock(NOW.toISOString()));
		setup(at(10 * 60_000), store);
		expect(screen.getByText('10m 0s')).toBeInTheDocument();
	});

	it('is not announced every second and labels the end date for screen readers', () => {
		const endsAt = at(90_000);
		setup(endsAt);
		const timer = screen.getByText('1m 30s');
		expect(timer).not.toHaveAttribute('aria-live', 'polite');
		expect(timer.closest('[aria-live]')).toBeNull();
		expect(screen.getByText(`Ends ${formatDate(endsAt)}`)).toHaveClass('sr-only');
	});

	it('clears its interval on unmount', () => {
		const { unmount } = setup(at(60_000));
		expect(vi.getTimerCount()).toBeGreaterThan(0);
		unmount();
		expect(vi.getTimerCount()).toBe(0);
	});
});

describe('Countdown with a moving end time', () => {
	it('follows a later endsAt, and starts ticking again if it had reached zero', () => {
		const store = makeStore();
		const view = (endsAt: string) => (
			<Provider store={store}>
				<Countdown endsAt={endsAt} />
			</Provider>
		);
		const { rerender } = render(view(at(2000)));
		act(() => void vi.advanceTimersByTime(3000));
		expect(screen.getByText('Ending…')).toBeInTheDocument();
		rerender(view(at(123_000)));
		expect(screen.getByText('2m 0s')).toBeInTheDocument();
		act(() => void vi.advanceTimersByTime(1000));
		expect(screen.getByText('1m 59s')).toBeInTheDocument();
	});
});
