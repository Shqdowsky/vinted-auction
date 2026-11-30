import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuctionDetail, Bid } from '@auction/shared';
import { formatDate, formatDay } from '../lib/format';
import { API_URL } from '../lib/config';
import { renderRoutes } from '../test/utils';
import { AuctionPage } from './AuctionPage';

const endsAt = new Date(Date.now() + 2 * 3_600_000 + 30 * 60_000).toISOString(); // stays "2h 2xm" for the whole run

function detail(over: Partial<AuctionDetail> = {}): AuctionDetail {
	return {
		id: 7,
		title: 'Denim jacket',
		description: 'Barely worn, size M.',
		category: 'women',
		status: 'active',
		images: [
			{ url: '/uploads/a.png', position: 0 },
			{ url: '/uploads/b.png', position: 1 },
		],
		startPrice: 1000,
		minIncrement: 50,
		currentPrice: 1500,
		bidCount: 2,
		endsAt,
		createdAt: '2026-11-27T10:00:00.000Z',
		leaderId: 5,
		winner: null,
		finalPrice: null,
		seller: { id: 2, name: 'Bob', avatar: null, memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 3 },
		serverTime: new Date().toISOString(),
		...over,
	};
}

const bid = (id: number, amount: number, name: string): Bid => ({
	id,
	auctionId: 7,
	amount,
	createdAt: '2026-11-30T11:00:00.000Z',
	user: { id: 10 + id, name, avatar: null },
});

let calls: { method: string; path: string; search: string }[] = [];
const server = setupServer();

function serve(auction: AuctionDetail = detail(), bids: Bid[] = [bid(2, 1500, 'Cleo'), bid(1, 1200, 'Dana')], total = bids.length) {
	server.use(
		http.get(`${API_URL}/auctions/:id`, () => HttpResponse.json({ auction })),
		http.get(`${API_URL}/auctions/:id/bids`, ({ request }) => {
			const page = Number(new URL(request.url).searchParams.get('page') ?? 1);
			return HttpResponse.json({ items: bids, page, pageSize: 20, total });
		}),
	);
}

function renderPage(path = '/auctions/7') {
	return renderRoutes(
		[
			{ path: '/auctions/:id', element: <AuctionPage /> },
			{ path: '/users/:id', element: <p>user page</p> },
			{ path: '/auctions', element: <p>list page</p> },
		],
		path,
	);
}

beforeAll(() => {
	server.events.on('request:start', ({ request }) => {
		const url = new URL(request.url);
		calls.push({ method: request.method, path: url.pathname, search: url.search });
	});
	server.listen({ onUnhandledRequest: 'error' });
});
beforeEach(() => {
	calls = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('active auction', () => {
	it('shows the info the contract provides', async () => {
		serve();
		renderPage();
		expect(await screen.findByRole('heading', { level: 1, name: 'Denim jacket' })).toBeInTheDocument();
		expect(screen.getByText('Women')).toBeInTheDocument();
		expect(screen.getByText('Barely worn, size M.')).toBeInTheDocument();
		const info = screen.getByRole('region', { name: 'Auction details' });
		expect(within(info).getByText('Current price').nextSibling).toHaveTextContent('€15.00');
		expect(within(info).getByText('Start price').nextSibling).toHaveTextContent('€10.00');
		expect(within(info).getByText('Minimum increment').nextSibling).toHaveTextContent('€0.50');
		expect(within(info).getByText('Status').nextSibling).toHaveTextContent('Active');
		expect(within(info).getByText('Ends').nextSibling).toHaveTextContent(formatDate(endsAt));
		expect(within(info).getByText(/^2h 2\dm$/)).toBeInTheDocument();
	});

	it('stores the clock offset from serverTime', async () => {
		serve(detail({ serverTime: new Date(Date.now() + 5 * 60_000).toISOString() }));
		const { store } = renderPage();
		await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
		expect(store.getState().clock.offset).toBeGreaterThan(5 * 60_000 - 5000);
		expect(store.getState().clock.offset).toBeLessThanOrEqual(5 * 60_000);
	});
});

describe('gallery', () => {
	it('shows the main image and thumbnails with alt text from the title', async () => {
		serve();
		renderPage();
		const main = await screen.findByRole('img', { name: 'Denim jacket' });
		expect(main).toHaveAttribute('src', `${API_URL}/uploads/a.png`);
		expect(screen.getAllByRole('button', { name: /^Show image \d of 2$/ })).toHaveLength(2);
	});

	it('switches the main image with a click and with the keyboard', async () => {
		serve();
		renderPage();
		const main = await screen.findByRole('img', { name: 'Denim jacket' });
		await userEvent.click(screen.getByRole('button', { name: 'Show image 2 of 2' }));
		expect(main).toHaveAttribute('src', `${API_URL}/uploads/b.png`);
		screen.getByRole('button', { name: 'Show image 1 of 2' }).focus();
		await userEvent.keyboard('{Enter}');
		expect(main).toHaveAttribute('src', `${API_URL}/uploads/a.png`);
		expect(screen.getByRole('button', { name: 'Show image 1 of 2' })).toHaveAttribute('aria-pressed', 'true');
	});

	it('shows a neutral placeholder and no thumbnails without images', async () => {
		serve(detail({ images: [] }));
		const { container } = renderPage();
		await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
		expect(screen.queryByRole('img')).toBeNull();
		expect(screen.queryByRole('button', { name: /Show image/ })).toBeNull();
		expect(container.querySelector('.gallery__main--empty')).not.toBeNull();
	});
});

describe('finished auctions', () => {
	it('ended: shows the winner and the final price, no countdown', async () => {
		serve(detail({ status: 'ended', winner: { id: 5, name: 'Cleo', avatar: null }, finalPrice: 1800, currentPrice: 1800 }));
		renderPage();
		await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
		const info = screen.getByRole('region', { name: 'Auction details' });
		expect(within(info).getByText('Status').nextSibling).toHaveTextContent('Ended');
		expect(within(info).getByText('Winner').nextSibling).toHaveTextContent('Cleo');
		expect(within(info).getByText('Final price').nextSibling).toHaveTextContent('€18.00');
		expect(info.querySelector('time')).toBeNull();
	});

	it('unsold: shows "No bids, unsold"', async () => {
		serve(detail({ status: 'unsold', bidCount: 0, currentPrice: 1000, leaderId: null }), []);
		renderPage();
		expect(await screen.findByText('No bids, unsold')).toBeInTheDocument();
		expect(screen.queryByText('Winner')).toBeNull();
	});
});

describe('bid history', () => {
	it('lists bids as returned (newest first) with name, amount and time', async () => {
		serve();
		renderPage();
		const history = await screen.findByRole('region', { name: 'Bid history' });
		const rows = await within(history).findAllByRole('listitem');
		expect(rows).toHaveLength(2);
		expect(rows[0]).toHaveTextContent('Cleo');
		expect(rows[0]).toHaveTextContent('€15.00');
		expect(rows[0]).toHaveTextContent(formatDate('2026-11-30T11:00:00.000Z'));
		expect(rows[1]).toHaveTextContent('Dana');
	});

	it('paginates through the bids endpoint', async () => {
		serve(detail(), [bid(2, 1500, 'Cleo')], 45);
		renderPage();
		const history = await screen.findByRole('region', { name: 'Bid history' });
		await within(history).findByText('Page 1 of 3');
		await userEvent.click(within(history).getByRole('button', { name: 'Next' }));
		await within(history).findByText('Page 2 of 3');
		expect(calls.filter((c) => c.path === '/auctions/7/bids').map((c) => c.search)).toEqual(['?page=1', '?page=2']);
	});

	it('shows "No bids yet" when there are none', async () => {
		serve(detail({ bidCount: 0, currentPrice: 1000, leaderId: null }), []);
		renderPage();
		expect(await screen.findByText('No bids yet')).toBeInTheDocument();
	});
});

describe('seller card', () => {
	it('shows initial fallback, name link, member since and auctions sold', async () => {
		serve();
		renderPage();
		const card = await screen.findByRole('region', { name: 'Seller' });
		expect(within(card).getByText('B')).toBeInTheDocument();
		expect(within(card).getByRole('link', { name: 'Bob' })).toHaveAttribute('href', '/users/2');
		expect(within(card).getByText(`Member since ${formatDay('2026-01-01T00:00:00.000Z')}`)).toBeInTheDocument();
		expect(within(card).getByText('3 auctions sold')).toBeInTheDocument();
	});

	it('uses the avatar image when there is one', async () => {
		serve(detail({ seller: { id: 2, name: 'Bob', avatar: '/uploads/bob.png', memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 1 } }));
		renderPage();
		const card = await screen.findByRole('region', { name: 'Seller' });
		expect(within(card).getByRole('img', { name: 'Bob' })).toHaveAttribute('src', `${API_URL}/uploads/bob.png`);
		expect(within(card).getByText('1 auction sold')).toBeInTheDocument();
	});
});

describe('bid panel (disabled until phase 4)', () => {
	it('is disabled, shows price and increment, does not compute a minimum bid and makes no calls', async () => {
		serve();
		renderPage();
		const panel = await screen.findByRole('region', { name: 'Place a bid' });
		expect(within(panel).getByRole('button', { name: 'Place bid' })).toBeDisabled();
		expect(within(panel).getByText('€15.00')).toBeInTheDocument();
		expect(within(panel).getByText('€0.50')).toBeInTheDocument();
		expect(within(panel).getByText('Bidding opens soon')).toBeInTheDocument();
		expect(screen.queryByText('€15.50')).toBeNull(); // currentPrice + minIncrement must not be computed on the client
		await userEvent.click(within(panel).getByRole('button', { name: 'Place bid' }));
		await waitFor(() => expect(calls).toHaveLength(2));
		expect(calls.every((c) => c.method === 'GET')).toBe(true);
		expect(calls.map((c) => c.path).sort()).toEqual(['/auctions/7', '/auctions/7/bids']);
	});
});

describe('error states', () => {
	it('unknown id (404) shows the not-found state', async () => {
		server.use(http.get(`${API_URL}/auctions/:id`, () => HttpResponse.json({ error: 'not_found' }, { status: 404 })));
		renderPage('/auctions/999');
		expect(await screen.findByRole('heading', { level: 1, name: 'Auction not found' })).toBeInTheDocument();
		expect(screen.getByRole('link', { name: 'Browse auctions' })).toHaveAttribute('href', '/auctions');
	});

	it.each(['abc', '0', '-3', '1.5'])('invalid id %s behaves the same, without a request', async (id) => {
		renderPage(`/auctions/${id}`);
		expect(await screen.findByRole('heading', { level: 1, name: 'Auction not found' })).toBeInTheDocument();
		expect(calls).toHaveLength(0);
	});

	it('shows a loading state first', async () => {
		serve();
		renderPage();
		expect(screen.getByText('Loading auction…')).toBeInTheDocument();
		await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
	});

	it('shows an error with retry on a server failure', async () => {
		let n = 0;
		server.use(
			http.get(`${API_URL}/auctions/:id`, () => (++n === 1 ? HttpResponse.json({ error: 'internal_error' }, { status: 500 }) : HttpResponse.json({ auction: detail() }))),
			http.get(`${API_URL}/auctions/:id/bids`, () => HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 })),
		);
		renderPage();
		expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
		await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
		expect(await screen.findByRole('heading', { level: 1, name: 'Denim jacket' })).toBeInTheDocument();
	});
});
