import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuctionSummary } from '@auction/shared';
import { API_URL } from '../lib/config';
import { renderRoutes } from '../test/utils';
import { AuctionsPage } from './AuctionsPage';

const seller = { id: 2, name: 'Bob', avatar: null };
const farFuture = new Date(Date.now() + 3 * 86_400_000 + 5 * 3_600_000 + 30 * 60_000).toISOString(); // +30 min margin: stays "3d 5h" for the whole test run

function auction(over: Partial<AuctionSummary> = {}): AuctionSummary {
	return {
		id: 7,
		title: 'Denim jacket',
		category: 'women',
		status: 'active',
		image: '/uploads/a.png',
		startPrice: 1000,
		currentPrice: 1500,
		bidCount: 2,
		endsAt: farFuture,
		seller,
		...over,
	};
}

let requests: URL[] = [];
const lastRequest = () => requests[requests.length - 1];
const server = setupServer();

function serve(items: AuctionSummary[] = [auction()], total = items.length) {
	server.use(
		http.get(`${API_URL}/auctions`, ({ request }) => {
			const url = new URL(request.url);
			requests.push(url);
			return HttpResponse.json({ items, page: Number(url.searchParams.get('page') ?? 1), pageSize: 20, total });
		}),
	);
}

function renderPage(path = '/auctions') {
	return renderRoutes(
		[
			{ path: '/auctions', element: <AuctionsPage /> },
			{ path: '/auctions/:id', element: <p>detail page</p> },
		],
		path,
	);
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	requests = [];
	window.scrollTo = vi.fn();
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('cards', () => {
	it('renders a card from the API with price, bids, seller and countdown', async () => {
		serve();
		renderPage();
		const card = await screen.findByRole('link', { name: /Denim jacket/ });
		expect(card).toHaveAttribute('href', '/auctions/7');
		expect(within(card).getByText('€15.00')).toBeInTheDocument();
		expect(within(card).getByText('2 bids')).toBeInTheDocument();
		expect(within(card).getByText('Bob')).toBeInTheDocument();
		expect(within(card).getByText('3d 5h')).toBeInTheDocument();
		expect(within(card).getByRole('img', { name: 'Denim jacket' })).toHaveAttribute('src', `${API_URL}/uploads/a.png`);
	});

	it('uses singular "1 bid" and a neutral placeholder when there is no image', async () => {
		serve([auction({ bidCount: 1, image: null })]);
		renderPage();
		const card = await screen.findByRole('link', { name: /Denim jacket/ });
		expect(within(card).getByText('1 bid')).toBeInTheDocument();
		expect(within(card).queryByRole('img')).toBeNull();
		expect(card.querySelector('.auction-card__image--empty')).not.toBeNull();
	});

	it('shows a Sold badge instead of a countdown for ended auctions', async () => {
		serve([auction({ status: 'ended' })]);
		renderPage('/auctions?status=ended');
		const card = await screen.findByRole('link', { name: /Denim jacket/ });
		expect(within(card).getByText('Sold')).toBeInTheDocument();
		expect(card.querySelector('time')).toBeNull();
	});

	it('shows an Unsold badge for unsold auctions', async () => {
		serve([auction({ status: 'unsold', bidCount: 0 })]);
		renderPage('/auctions?status=unsold');
		const card = await screen.findByRole('link', { name: /Denim jacket/ });
		expect(within(card).getByText('Unsold')).toBeInTheDocument();
	});

	it('shows skeleton cards while loading', async () => {
		serve();
		renderPage();
		expect(screen.getAllByTestId('auction-skeleton').length).toBeGreaterThan(0);
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(screen.queryByTestId('auction-skeleton')).toBeNull();
	});
});

describe('filters write to the URL and the API', () => {
	it('category', async () => {
		serve();
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		await userEvent.selectOptions(screen.getByLabelText('Category'), 'men');
		await waitFor(() => expect(lastRequest().searchParams.get('category')).toBe('men'));
		expect(router.state.location.search).toBe('?category=men');
	});

	it('status', async () => {
		serve();
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		await userEvent.selectOptions(screen.getByLabelText('Status'), 'ended');
		await waitFor(() => expect(lastRequest().searchParams.get('status')).toBe('ended'));
		expect(router.state.location.search).toBe('?status=ended');
	});

	it.each([
		['ending_soon', 'Ending soon'],
		['price_asc', 'Price: low to high'],
		['price_desc', 'Price: high to low'],
	])('sort %s', async (value, label) => {
		serve();
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		await userEvent.selectOptions(screen.getByLabelText('Sort by'), label);
		await waitFor(() => expect(lastRequest().searchParams.get('sort')).toBe(value));
		expect(router.state.location.search).toBe(`?sort=${value}`);
	});

	it('disables Newest and Ending soon for ended and unsold auctions and sorts by price instead', async () => {
		serve();
		const { router } = renderPage('/auctions?sort=ending_soon');
		await screen.findByRole('link', { name: /Denim jacket/ });
		const sort = screen.getByLabelText('Sort by');
		expect(within(sort).getByRole('option', { name: 'Newest' })).toBeEnabled();
		expect(within(sort).getByRole('option', { name: 'Ending soon' })).toBeEnabled();
		expect(sort).toHaveValue('ending_soon');

		await userEvent.selectOptions(screen.getByLabelText('Status'), 'ended');
		await waitFor(() => expect(lastRequest().searchParams.get('status')).toBe('ended'));
		expect(lastRequest().searchParams.get('sort')).toBe('price_asc');
		expect(router.state.location.search).toBe('?status=ended');
		expect(within(sort).getByRole('option', { name: 'Newest' })).toBeDisabled();
		expect(within(sort).getByRole('option', { name: 'Ending soon' })).toBeDisabled();
		expect(within(sort).getByRole('option', { name: 'Price: low to high' })).toBeEnabled();
		expect(sort).toHaveValue('price_asc');

		await userEvent.selectOptions(screen.getByLabelText('Status'), 'unsold');
		await waitFor(() => expect(lastRequest().searchParams.get('status')).toBe('unsold'));
		expect(within(sort).getByRole('option', { name: 'Newest' })).toBeDisabled();
	});

	it('a pasted link with an unsupported sort for an ended auction falls back to price_asc', async () => {
		serve();
		renderPage('/auctions?status=ended&sort=newest');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(lastRequest().searchParams.get('sort')).toBe('price_asc');
		expect(screen.getByLabelText('Sort by')).toHaveValue('price_asc');
	});

	it('min and max price are typed in euros and sent in cents', async () => {
		serve();
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		await userEvent.type(screen.getByLabelText('Min price (€)'), '5.50');
		await userEvent.tab();
		await waitFor(() => expect(lastRequest().searchParams.get('minPrice')).toBe('550'));
		await userEvent.type(screen.getByLabelText('Max price (€)'), '20{Enter}');
		await waitFor(() => expect(lastRequest().searchParams.get('maxPrice')).toBe('2000'));
		expect(router.state.location.search).toBe('?minPrice=550&maxPrice=2000');
	});

	it('clearing a price field removes it from the URL', async () => {
		serve();
		const { router } = renderPage('/auctions?minPrice=500');
		await screen.findByRole('link', { name: /Denim jacket/ });
		const input = screen.getByLabelText('Min price (€)');
		expect(input).toHaveValue('5');
		await userEvent.clear(input);
		await userEvent.tab();
		await waitFor(() => expect(router.state.location.search).toBe(''));
		expect(lastRequest().searchParams.has('minPrice')).toBe(false);
	});

	it('changing a filter resets the page to 1', async () => {
		serve([auction()], 60);
		const { router } = renderPage('/auctions?page=3&category=kids');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(lastRequest().searchParams.get('page')).toBe('3');
		await userEvent.selectOptions(screen.getByLabelText('Status'), 'unsold');
		await waitFor(() => expect(lastRequest().searchParams.get('status')).toBe('unsold'));
		expect(lastRequest().searchParams.has('page')).toBe(false);
		expect(router.state.location.search).toBe('?category=kids&status=unsold');
	});

	it('shows the q chip from the header search and clears it', async () => {
		serve();
		const { router } = renderPage('/auctions?q=jacket&category=women');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(lastRequest().searchParams.get('q')).toBe('jacket');
		await userEvent.click(screen.getByRole('button', { name: 'Clear search "jacket"' }));
		await waitFor(() => expect(lastRequest().searchParams.has('q')).toBe(false));
		expect(router.state.location.search).toBe('?category=women');
		expect(screen.queryByRole('button', { name: /Clear search/ })).toBeNull();
	});
});

describe('URL is the source of truth', () => {
	it('restores every control and the API query from a pasted link', async () => {
		serve();
		renderPage('/auctions?category=kids&status=ended&sort=price_desc&minPrice=500&maxPrice=1050&q=hat&page=2');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(Object.fromEntries(lastRequest().searchParams)).toEqual({
			category: 'kids',
			status: 'ended',
			sort: 'price_desc',
			minPrice: '500',
			maxPrice: '1050',
			q: 'hat',
			page: '2',
		});
		expect(screen.getByLabelText('Category')).toHaveValue('kids');
		expect(screen.getByLabelText('Status')).toHaveValue('ended');
		expect(screen.getByLabelText('Sort by')).toHaveValue('price_desc');
		expect(screen.getByLabelText('Min price (€)')).toHaveValue('5');
		expect(screen.getByLabelText('Max price (€)')).toHaveValue('10.50');
	});

	it('ignores invalid values instead of sending them to the API', async () => {
		serve();
		renderPage('/auctions?category=bogus&status=pending&sort=nope&minPrice=abc&maxPrice=-4&page=0&q=');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(requests).toHaveLength(1);
		expect(lastRequest().search).toBe('');
		expect(screen.getByLabelText('Category')).toHaveValue('');
		expect(screen.getByLabelText('Status')).toHaveValue('active');
		expect(screen.getByLabelText('Sort by')).toHaveValue('newest');
	});

	it('follows back/forward navigation', async () => {
		serve();
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		await userEvent.selectOptions(screen.getByLabelText('Category'), 'men');
		await waitFor(() => expect(screen.getByLabelText('Category')).toHaveValue('men'));
		await router.navigate(-1);
		await waitFor(() => expect(screen.getByLabelText('Category')).toHaveValue(''));
		expect(router.state.location.search).toBe('');
		expect(requests.map((r) => r.searchParams.get('category'))).toEqual([null, 'men']); // going back is served from the RTK cache
		await router.navigate(1);
		await waitFor(() => expect(screen.getByLabelText('Category')).toHaveValue('men'));
		expect(router.state.location.search).toBe('?category=men');
	});
});

describe('states', () => {
	it('shows the empty state', async () => {
		serve([], 0);
		renderPage();
		expect(await screen.findByText('No auctions match')).toBeInTheDocument();
	});

	it('shows an error with a retry button that refetches', async () => {
		let calls = 0;
		server.use(
			http.get(`${API_URL}/auctions`, () => {
				calls++;
				if (calls === 1) return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
				return HttpResponse.json({ items: [auction()], page: 1, pageSize: 20, total: 1 });
			}),
		);
		renderPage();
		expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
		await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
		expect(await screen.findByRole('link', { name: /Denim jacket/ })).toBeInTheDocument();
		expect(screen.queryByRole('alert')).toBeNull();
	});
});

describe('pagination', () => {
	it('shows page x of y from total and pageSize and moves with Next/Previous', async () => {
		serve([auction()], 45);
		const { router } = renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		const nav = screen.getByRole('navigation', { name: 'Pagination' });
		expect(within(nav).getByText('Page 1 of 3')).toBeInTheDocument();
		expect(within(nav).getByRole('button', { name: 'Previous' })).toBeDisabled();

		await userEvent.click(within(nav).getByRole('button', { name: 'Next' }));
		await waitFor(() => expect(lastRequest().searchParams.get('page')).toBe('2'));
		expect(router.state.location.search).toBe('?page=2');
		expect(window.scrollTo).toHaveBeenCalled();
		expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument();

		await userEvent.click(screen.getByRole('button', { name: 'Previous' }));
		await waitFor(() => expect(router.state.location.search).toBe(''));
	});

	it('disables Next on the last page', async () => {
		serve([auction()], 45);
		renderPage('/auctions?page=3');
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();
	});

	it('is hidden when everything fits on one page', async () => {
		serve([auction()], 20);
		renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		expect(screen.queryByRole('navigation', { name: 'Pagination' })).toBeNull();
	});
});

describe('phone filters toggle', () => {
	it('toggles the filter panel with aria-expanded', async () => {
		serve();
		renderPage();
		await screen.findByRole('link', { name: /Denim jacket/ });
		const toggle = screen.getByRole('button', { name: 'Filters' });
		expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await userEvent.click(toggle);
		expect(toggle).toHaveAttribute('aria-expanded', 'true');
	});
});
