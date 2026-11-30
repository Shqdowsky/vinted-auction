import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '../test/utils';
import { SearchBar } from './SearchBar';

const routes = [{ path: '*', element: <SearchBar /> }];
const box = () => screen.getByRole('searchbox', { name: /search/i });
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

beforeEach(() => {
	vi.useFakeTimers();
	// Testing Library only advances fake timers inside its async helpers when a `jest` global exists; Vitest has none.
	vi.stubGlobal('jest', { advanceTimersByTime: vi.advanceTimersByTime.bind(vi) });
});
afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

function setup() {
	return userEvent.setup({ delay: null }); // no internal timer waits, so the fake clock only moves when the test says so
}

describe('SearchBar (debounced)', () => {
	it('does not navigate while typing, then navigates once after the pause', async () => {
		const user = setup();
		const { router } = renderRoutes(routes, '/login');
		await user.type(box(), 'red');
		expect(router.state.location.pathname).toBe('/login');
		wait(399);
		expect(router.state.location.pathname).toBe('/login');
		wait(1);
		expect(router.state.location.pathname).toBe('/auctions');
		expect(router.state.location.search).toBe('?q=red');
	});

	it('Enter submits immediately', async () => {
		const user = setup();
		const { router } = renderRoutes(routes, '/login');
		await user.type(box(), 'red jacket{Enter}');
		expect(router.state.location.search).toBe('?q=red+jacket');
		wait(1000);
		expect(router.state.location.search).toBe('?q=red+jacket'); // the debounce does not navigate a second time
	});

	it('keeps the other filters and resets the page when searching on /auctions', async () => {
		const user = setup();
		const { router } = renderRoutes(routes, '/auctions?category=men&status=ended&page=3');
		await user.type(box(), 'coat');
		wait(400);
		expect(router.state.location.pathname).toBe('/auctions');
		expect(Object.fromEntries(new URLSearchParams(router.state.location.search))).toEqual({ category: 'men', status: 'ended', q: 'coat' });
	});

	it('clearing the input removes q from the URL', async () => {
		const user = setup();
		const { router } = renderRoutes(routes, '/auctions?q=hat&category=men');
		expect(box()).toHaveValue('hat');
		await user.clear(box());
		wait(400);
		expect(router.state.location.search).toBe('?category=men');
	});

	it('does not navigate on its own when nothing was typed', () => {
		const { router } = renderRoutes(routes, '/login');
		wait(2000);
		expect(router.state.location.pathname).toBe('/login');
	});

	it('follows q changes made elsewhere (chip cleared, back button)', async () => {
		const { router } = renderRoutes(routes, '/auctions?q=hat');
		expect(box()).toHaveValue('hat');
		await act(() => router.navigate('/auctions'));
		expect(box()).toHaveValue('');
		await act(() => router.navigate('/auctions?q=scarf'));
		expect(box()).toHaveValue('scarf');
	});
});
