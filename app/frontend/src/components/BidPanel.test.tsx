import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AuctionDetail, PlaceBidResponse } from '@auction/shared';
import { bidReceived } from '../features/live/liveActions';
import { API_URL } from '../lib/config';
import { renderRoutes, testUser } from '../test/utils';
import { BidHistory } from './BidHistory';
import { BidPanel } from './BidPanel';

const endsAt = new Date(Date.now() + 3 * 3_600_000).toISOString();

function detail(over: Partial<AuctionDetail> = {}): AuctionDetail {
	return {
		id: 7,
		title: 'Denim jacket',
		description: '',
		category: 'women',
		status: 'active',
		images: [],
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

function accepted(amount: number): PlaceBidResponse {
	return {
		bid: { id: 90, auctionId: 7, amount, createdAt: new Date().toISOString(), user: { id: testUser.id, name: testUser.name, avatar: null } },
		auction: { currentPrice: amount, bidCount: 3, endsAt, leaderId: testUser.id },
		extended: false,
	};
}

let posts: { body: unknown; auth: string | null }[] = [];
const server = setupServer();

/** Every POST is recorded; `respond` decides the answer (default: accept the amount sent). */
function serve(respond?: (amount: number) => Response | Promise<Response>) {
	server.use(
		http.post(`${API_URL}/auctions/7/bids`, async ({ request }) => {
			const body = (await request.json()) as { amount: number };
			posts.push({ body, auth: request.headers.get('Authorization') });
			return respond ? respond(body.amount) : HttpResponse.json(accepted(body.amount), { status: 201 });
		}),
	);
}

const refuse = (status: number, error: string, details?: unknown) => () => HttpResponse.json({ error, details }, { status });

function renderPanel(auction: AuctionDetail = detail(), opts: { loggedIn?: boolean; history?: boolean } = {}) {
	return renderRoutes(
		[
			{
				path: '/auctions/7',
				element: (
					<>
						<BidPanel auction={auction} />
						{opts.history && <BidHistory auctionId={7} />}
					</>
				),
			},
			{ path: '/login', element: <p>login page</p> },
		],
		'/auctions/7',
		{ loggedIn: opts.loggedIn ?? true },
	);
}

const panel = () => screen.getByRole('region', { name: 'Place a bid' });
const input = () => within(panel()).getByLabelText('Your bid (€)');
const button = () => within(panel()).getByRole('button', { name: /Plac(e|ing) bid/ });
const hint = () => within(panel()).getByText(/^Minimum bid:/);

async function submit(amount: string) {
	await userEvent.clear(input());
	if (amount) await userEvent.type(input(), amount);
	await userEvent.click(button());
}

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	posts = [];
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('minimum bid hint', () => {
	it('is the current price plus the minimum increment', () => {
		renderPanel();
		expect(hint()).toHaveTextContent('Minimum bid: €15.50');
		expect(input()).toHaveAccessibleDescription('Minimum bid: €15.50');
	});

	it('is the start price while there are no bids', () => {
		renderPanel(detail({ bidCount: 0, currentPrice: 1000, leaderId: null }));
		expect(hint()).toHaveTextContent('Minimum bid: €10.00');
	});

	it('follows live bids', () => {
		const { store } = renderPanel();
		act(() => void store.dispatch(bidReceived({ auctionId: 7, amount: 2000, bidder: { id: 8, name: 'Cleo', avatar: null }, bidCount: 3, endsAt }, endsAt, testUser.id)));
		expect(hint()).toHaveTextContent('Minimum bid: €20.50');
		expect(within(panel()).getByText('€20.00')).toBeInTheDocument();
	});
});

describe('placing a bid', () => {
	it.each([
		['16', 1600],
		['15,5', 1550],
		['19.99', 1999],
		['0.29', 29],
	])('sends %s euros as %i cents with the token', async (typed, cents) => {
		serve();
		renderPanel();
		await submit(typed);
		await waitFor(() => expect(posts).toEqual([{ body: { amount: cents }, auth: 'Bearer tok' }]));
	});

	it.each(['', 'abc', '1.234', '0', '-5', '1e3'])('refuses "%s" without a request', async (typed) => {
		renderPanel();
		await submit(typed);
		expect(input()).toHaveAttribute('aria-invalid', 'true');
		expect(input()).toHaveAccessibleDescription('Enter an amount in euros, for example 12.50');
		expect(posts).toEqual([]);
	});

	it('applies the answer at once: new price, empty field, leading state and a history row', async () => {
		serve();
		server.use(
			http.get(`${API_URL}/auctions/7/bids`, () =>
				HttpResponse.json({ items: [{ id: 80, auctionId: 7, amount: 1500, createdAt: '2026-11-30T11:00:00.000Z', user: { id: 5, name: 'Cleo', avatar: null } }], page: 1, pageSize: 20, total: 1 }),
			),
		);
		const { store } = renderPanel(detail(), { history: true });
		const history = screen.getByRole('region', { name: 'Bid history' });
		await within(history).findByText('Cleo');

		await submit('16');
		expect(await within(panel()).findByText('Bid placed.')).toBeInTheDocument();
		expect(within(panel()).getByText('€16.00')).toBeInTheDocument();
		expect(input()).toHaveValue('');
		expect(button()).toBeDisabled();
		expect(within(panel()).getByText('You are already the highest bidder.')).toBeInTheDocument();
		expect(store.getState().live.auctions[7]?.values?.bidCount).toBe(3);
		const rows = within(history).getAllByRole('listitem');
		expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('€16.00'), expect.stringContaining('€15.00')]);
	});

	it('drops the confirmation once someone else takes the lead', async () => {
		serve();
		const { store } = renderPanel();
		await submit('16');
		await within(panel()).findByText('Bid placed.');
		act(() => void store.dispatch(bidReceived({ auctionId: 7, amount: 2000, bidder: { id: 8, name: 'Cleo', avatar: null }, bidCount: 4, endsAt }, endsAt, testUser.id)));
		expect(within(panel()).queryByText('Bid placed.')).toBeNull();
		expect(button()).toBeEnabled();
	});

	it('shows a busy state and sends one request on a double submit', async () => {
		serve(async (amount) => {
			await delay(100);
			return HttpResponse.json(accepted(amount), { status: 201 });
		});
		renderPanel();
		await userEvent.type(input(), '16');
		const form = input().closest('form')!;
		fireEvent.submit(form);
		fireEvent.submit(form);
		await waitFor(() => expect(button()).toHaveTextContent('Placing bid…'));
		expect(button()).toBeDisabled();
		expect(input()).toBeDisabled();
		await within(panel()).findByText('Bid placed.');
		expect(posts).toHaveLength(1);
	});
});

describe('errors', () => {
	it('bid_too_low shows the server minimum and updates the hint', async () => {
		serve(refuse(400, 'bid_too_low', { minAmount: 2050 }));
		renderPanel();
		await submit('16');
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Your bid is too low. The minimum bid is €20.50.');
		expect(hint()).toHaveTextContent('Minimum bid: €20.50');
		expect(input()).toHaveValue('16');
		expect(button()).toBeEnabled();
	});

	it('a later bid raises the hint above an old server minimum', async () => {
		serve(refuse(400, 'bid_too_low', { minAmount: 2050 }));
		const { store } = renderPanel();
		await submit('16');
		await within(panel()).findByRole('alert');
		act(() => void store.dispatch(bidReceived({ auctionId: 7, amount: 3000, bidder: { id: 8, name: 'Cleo', avatar: null }, bidCount: 4, endsAt }, endsAt, testUser.id)));
		expect(hint()).toHaveTextContent('Minimum bid: €30.50');
	});

	it.each([
		[403, 'own_auction', 'You cannot bid on your own auction.'],
		[409, 'auction_ended', 'This auction has ended.'],
		[409, 'already_leading', 'You are already the highest bidder.'],
		[404, 'not_found', 'We could not find what you were looking for.'],
		[500, 'internal_error', 'Something went wrong. Please try again.'],
	])('%i %s has its message and keeps the amount', async (status, code, message) => {
		serve(refuse(status, code));
		renderPanel();
		await submit('16');
		expect(await within(panel()).findByRole('alert')).toHaveTextContent(message);
		expect(input()).toHaveValue('16');
		expect(button()).toBeEnabled();
	});

	it('validation_error marks the amount field with the server reason', async () => {
		serve(refuse(400, 'validation_error', { amount: 'must be an integer' }));
		renderPanel();
		await submit('16');
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Please check the highlighted fields.');
		expect(input()).toHaveAttribute('aria-invalid', 'true');
		expect(input()).toHaveAccessibleDescription('must be an integer');
		expect(input()).toHaveValue('16');
	});

	it('network failure', async () => {
		serve(() => HttpResponse.error());
		renderPanel();
		await submit('16');
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Could not reach the server. Please try again.');
		expect(input()).toHaveValue('16');
	});

	it('unauthorized ends the session and asks to log in', async () => {
		serve(refuse(401, 'unauthorized'));
		const { store } = renderPanel();
		await submit('16');
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Please log in to continue.');
		expect(store.getState().auth.token).toBeNull();
		expect(within(panel()).getByRole('link', { name: 'Log in to bid' })).toHaveAttribute('href', '/login');
		expect(button()).toBeDisabled();
		expect(input()).toHaveValue('16');
	});

	it('rate_limited counts the seconds down and gives the button back at zero', async () => {
		serve(refuse(429, 'rate_limited', { retryAfterSeconds: 2 }));
		renderPanel();
		await submit('16');
		expect(await within(panel()).findByText('Too many bids. Try again in 2 seconds.', { ignore: '.sr-only' })).toBeInTheDocument();
		expect(button()).toBeDisabled();
		expect(input()).toHaveValue('16');
		// announced once, not every second
		expect(within(panel()).getByRole('alert')).toHaveClass('sr-only');
		expect(await within(panel()).findByText('Too many bids. Try again in 1 second.', { ignore: '.sr-only' }, { timeout: 2000 })).toBeInTheDocument();
		await waitFor(() => expect(button()).toBeEnabled(), { timeout: 2000 });
		expect(within(panel()).queryByText(/Too many bids/)).toBeNull();
		expect(input()).toHaveValue('16');
	});

	it('the next attempt clears the old error', async () => {
		serve(refuse(500, 'internal_error'));
		renderPanel();
		await submit('16');
		await within(panel()).findByRole('alert');
		serve();
		await userEvent.click(button());
		await within(panel()).findByText('Bid placed.');
		expect(within(panel()).queryByRole('alert')).toBeNull();
	});
});

describe('disabled states', () => {
	function expectDisabled(explanation: string) {
		expect(within(panel()).getByText(explanation)).toBeInTheDocument();
		expect(input()).toBeDisabled();
		expect(button()).toBeDisabled();
	}

	it('logged out', async () => {
		renderPanel(detail(), { loggedIn: false });
		const link = within(panel()).getByRole('link', { name: 'Log in to bid' });
		expect(input()).toBeDisabled();
		expect(button()).toBeDisabled();
		await userEvent.click(link);
		expect(await screen.findByText('login page')).toBeInTheDocument();
	});

	it('the seller', () => {
		renderPanel(detail({ seller: { id: testUser.id, name: 'Anna', avatar: null, memberSince: endsAt, auctionsSold: 0 } }));
		expectDisabled('This is your auction, so you cannot bid on it.');
	});

	it('the highest bidder', () => {
		renderPanel(detail({ leaderId: testUser.id }));
		expectDisabled('You are already the highest bidder.');
	});

	it.each([
		['ended', 'This auction has ended.'],
		['unsold', 'This auction ended without bids.'],
	] as const)('an %s auction', (status, reason) => {
		renderPanel(detail({ status }));
		expectDisabled(reason);
	});

	it('the countdown reaching zero', async () => {
		renderPanel(detail({ endsAt: new Date(Date.now() + 1200).toISOString() }));
		expect(button()).toBeEnabled();
		await waitFor(() => expect(button()).toBeDisabled(), { timeout: 3000 });
		expectDisabled('Ending…');
	});

	it('is enabled again when a live bid extends the end time', () => {
		const { store } = renderPanel(detail({ endsAt: new Date(Date.now() - 1000).toISOString() }));
		expectDisabled('Ending…');
		act(() => void store.dispatch(bidReceived({ auctionId: 7, amount: 2000, bidder: { id: 8, name: 'Cleo', avatar: null }, bidCount: 3, endsAt }, endsAt, testUser.id)));
		expect(button()).toBeEnabled();
	});
});
