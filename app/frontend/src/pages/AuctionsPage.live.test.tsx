import { resolve } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import * as sass from 'sass';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_SIZE, SOCKET_EVENTS, type AuctionDetail, type AuctionSummary, type BidNewPayload } from '@auction/shared';
import { liveStart } from '../features/live/liveActions';
import { API_URL } from '../lib/config';
import { lastSocket, resetSockets, type FakeSocket } from '../test/fakeSocket';
import { renderRoutes } from '../test/utils';
import { AuctionsPage } from './AuctionsPage';

vi.mock('socket.io-client', () => import('../test/fakeSocket'));

const { auctionJoin, auctionLeave, bidNew } = SOCKET_EVENTS;
const endsAt = new Date(Date.now() + 2 * 3_600_000 + 30 * 60_000).toISOString(); // stays "2h 2xm"
const extended = new Date(Date.now() + 5 * 3_600_000 + 30 * 60_000).toISOString(); // stays "5h 2xm"

const auction = (id: number, over: Partial<AuctionSummary> = {}): AuctionSummary => ({
	id,
	title: `Item ${id}`,
	category: 'women',
	status: 'active',
	image: null,
	startPrice: 1000,
	currentPrice: 1500,
	bidCount: 2,
	endsAt,
	seller: { id: 2, name: 'Bob', avatar: null },
	...over,
});

const bid = (auctionId: number, bidCount: number, amount: number): BidNewPayload => ({
	auctionId,
	amount,
	bidder: { id: 9, name: 'Cleo', avatar: null },
	bidCount,
	endsAt: extended,
});

const server = setupServer();
let pages: AuctionSummary[][];
let total: number;
let fail = false;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	resetSockets();
	window.scrollTo = vi.fn();
	pages = [[auction(1), auction(2)], [auction(3)]];
	total = PAGE_SIZE + 1;
	fail = false;
	server.use(
		http.get(`${API_URL}/auctions`, ({ request }) => {
			if (fail) return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
			const page = Number(new URL(request.url).searchParams.get('page') ?? 1);
			return HttpResponse.json({ items: pages[page - 1] ?? [], page, pageSize: PAGE_SIZE, total });
		}),
	);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function openGrid(path = '/auctions') {
	const view = renderRoutes(
		[
			{ path: '/auctions', element: <AuctionsPage /> },
			{ path: '/elsewhere', element: <p>elsewhere</p> },
		],
		path,
	);
	act(() => void view.store.dispatch(liveStart()));
	const socket = lastSocket();
	act(() => socket.open());
	await screen.findByRole('link', { name: /Item 1(?!\d)/ });
	return { ...view, socket };
}

const card = (id: number) => screen.getByRole('link', { name: new RegExp(`Item ${id}\\b`) });

/** Rooms the server would have this socket in, from what was sent. */
function joined(socket: FakeSocket): number[] {
	const rooms = new Set<number>();
	for (const { event, payload } of socket.sent) {
		const id = (payload as { auctionId: number }).auctionId;
		if (event === auctionJoin) rooms.add(id);
		if (event === auctionLeave) rooms.delete(id);
	}
	return [...rooms].sort((a, b) => a - b);
}

describe('rooms of the grid', () => {
	it('are those of the visible cards', async () => {
		const { socket } = await openGrid();
		expect(joined(socket)).toEqual([1, 2]);
	});

	it('are at most one page', async () => {
		pages = [Array.from({ length: PAGE_SIZE }, (_, i) => auction(i + 1))];
		const { socket } = await openGrid();
		expect(joined(socket)).toHaveLength(PAGE_SIZE);
	});

	it('change with the page', async () => {
		const { socket } = await openGrid();
		await userEvent.click(screen.getByRole('button', { name: 'Next' }));
		await screen.findByRole('link', { name: /Item 3/ });
		await waitFor(() => expect(joined(socket)).toEqual([3]));
		expect(socket.roomsSent(auctionLeave)).toEqual([1, 2]);
	});

	it('are left on unmount', async () => {
		const { socket, router } = await openGrid();
		await act(() => router.navigate('/elsewhere'));
		expect(joined(socket)).toEqual([]);
		expect(socket.roomsSent(auctionLeave)).toEqual([1, 2]);
	});

	it('are left when the cards give way to an error', async () => {
		const { socket } = await openGrid();
		fail = true;
		await userEvent.click(screen.getByRole('button', { name: 'Next' }));
		await screen.findByRole('alert');
		expect(joined(socket)).toEqual([]);
	});
});

describe('live cards', () => {
	it('start from the REST values', async () => {
		await openGrid();
		expect(within(card(1)).getByText('€15.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('2 bids')).toBeInTheDocument();
	});

	it('update price, bid count and countdown on bid:new, only for that auction', async () => {
		const { socket } = await openGrid();
		act(() => socket.server(bidNew, bid(1, 3, 1800)));
		expect(within(card(1)).getByText('€18.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('3 bids')).toBeInTheDocument();
		expect(within(card(1)).getByText(/^5h 2\dm$/)).toBeInTheDocument();
		expect(within(card(2)).getByText('€15.00')).toBeInTheDocument();
		expect(within(card(2)).getByText(/^2h 2\dm$/)).toBeInTheDocument();
	});

	it('keep the live value when the list is fetched again with older data, and take newer data', async () => {
		const { socket, router } = await openGrid();
		act(() => socket.server(bidNew, bid(1, 3, 1800)));
		await act(() => router.navigate('/elsewhere'));
		pages = [[auction(1), auction(2, { bidCount: 6, currentPrice: 2600 })]];
		await act(() => router.navigate('/auctions'));
		await waitFor(() => expect(within(card(2)).getByText('€26.00')).toBeInTheDocument());
		expect(within(card(1)).getByText('€18.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('3 bids')).toBeInTheDocument();
	});
});

describe('a card that missed auction:ended', () => {
	const cleo = { id: 9, name: 'Cleo', avatar: null };
	let answer: Partial<AuctionDetail> | 'error';
	let detailIds: number[];
	let listFetches: number;

	/** Opens the grid, then takes over the clock and lets auction 1 end 2 s from now. */
	async function openEnding() {
		detailIds = [];
		listFetches = 0;
		server.use(
			http.get(`${API_URL}/auctions/:id`, ({ params }) => {
				detailIds.push(Number(params.id));
				if (answer === 'error') return HttpResponse.json({ error: 'internal_error' }, { status: 500 });
				return HttpResponse.json({ auction: { ...auction(1, { bidCount: 3, currentPrice: 1800 }), leaderId: cleo.id, winner: null, finalPrice: null, serverTime: new Date().toISOString(), ...answer } });
			}),
		);
		const view = await openGrid();
		server.events.on('request:start', ({ request }) => {
			if (new URL(request.url).pathname.endsWith('/auctions')) listFetches += 1;
		});
		vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.now() });
		const soon = new Date(Date.now() + 2000).toISOString();
		act(() => view.socket.server(bidNew, { ...bid(1, 3, 1800), endsAt: soon }));
		answer = typeof answer === 'object' ? { endsAt: soon, ...answer } : answer;
		return view;
	}
	const pass = async (ms: number) => {
		for (let done = 0; done < ms; done += 500) await act(() => vi.advanceTimersByTimeAsync(500));
	};

	afterEach(() => {
		vi.useRealTimers();
		server.events.removeAllListeners();
	});

	it('fetches only that auction, shows the result and leaves its room', async () => {
		answer = { status: 'ended', winner: cleo, finalPrice: 1800 };
		const { socket } = await openEnding();
		await pass(3000);
		expect(within(card(1)).getByText('Ending…')).toBeInTheDocument();
		expect(detailIds).toEqual([]);
		await pass(5000);
		await waitFor(() => expect(within(card(1)).getByText('Sold')).toBeInTheDocument());
		expect(within(card(1)).getByText('€18.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('Final price')).toBeInTheDocument();
		expect(socket.roomsSent(auctionLeave)).toEqual([1]);
		await pass(30_000);
		expect(detailIds).toEqual([1]);
		expect(listFetches).toBe(0);
	}, 20_000);

	it('counts down again when the auction turns out to be extended', async () => {
		answer = { endsAt: extended };
		await openEnding();
		answer = { endsAt: extended };
		await pass(8000);
		await waitFor(() => expect(within(card(1)).getByText(/^5h 2\dm$/)).toBeInTheDocument());
		expect(detailIds).toEqual([1]);
	}, 20_000);

	it('tries again after a failed fetch and stays in the list', async () => {
		answer = 'error';
		await openEnding();
		await pass(8000);
		await waitFor(() => expect(detailIds).toEqual([1]));
		expect(within(card(1)).getByText('Ending…')).toBeInTheDocument();
		answer = { status: 'unsold', bidCount: 3 };
		await pass(11_000);
		await waitFor(() => expect(within(card(1)).getByText('Not sold')).toBeInTheDocument());
		expect(detailIds).toEqual([1, 1]);
	}, 20_000);
});

describe('ended and unsold cards', () => {
	const cleo = { id: 9, name: 'Cleo', avatar: null };
	const soldEvent = (auctionId: number) => ({ auctionId, status: 'ended', winner: cleo, finalPrice: 1800 });
	const unsoldEvent = (auctionId: number) => ({ auctionId, status: 'unsold', winner: null, finalPrice: null });
	const countdown = (id: number) => card(id).querySelector('.countdown');

	it('from REST: badge, final price, muted, no countdown and no room', async () => {
		pages = [[auction(1, { status: 'ended', currentPrice: 2600 }), auction(2, { status: 'unsold', bidCount: 0, currentPrice: 1000 })]];
		const { socket } = await openGrid('/auctions?status=ended');
		expect(within(card(1)).getByText('Sold')).toHaveClass('badge--ended');
		expect(within(card(1)).getByText('€26.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('Final price')).toBeInTheDocument();
		expect(card(1)).toHaveClass('auction-card--over');
		expect(countdown(1)).toBeNull();
		expect(within(card(2)).getByText('Unsold')).toHaveClass('badge--unsold');
		expect(within(card(2)).getByText('Not sold')).toBeInTheDocument();
		expect(within(card(2)).queryByText('Final price')).toBeNull();
		expect(card(2)).toHaveClass('auction-card--over');
		expect(countdown(2)).toBeNull();
		expect(joined(socket)).toEqual([]);
	});

	it('live: the visible card changes and only its room is left', async () => {
		const { socket } = await openGrid();
		expect(card(1)).not.toHaveClass('auction-card--over');
		act(() => socket.server(SOCKET_EVENTS.auctionEnded, soldEvent(1)));
		expect(within(card(1)).getByText('Sold')).toBeInTheDocument();
		expect(within(card(1)).getByText('€18.00')).toBeInTheDocument();
		expect(within(card(1)).getByText('Final price')).toBeInTheDocument();
		expect(card(1)).toHaveClass('auction-card--over');
		expect(countdown(1)).toBeNull();
		expect(countdown(2)).not.toBeNull();
		expect(socket.roomsSent(auctionLeave)).toEqual([1]);
		expect(socket.roomsSent(auctionJoin)).toEqual([1, 2]); // the other card is not rejoined
	});

	it('live: unsold', async () => {
		const { socket } = await openGrid();
		act(() => socket.server(SOCKET_EVENTS.auctionEnded, unsoldEvent(2)));
		expect(within(card(2)).getByText('Unsold')).toBeInTheDocument();
		expect(within(card(2)).getByText('Not sold')).toBeInTheDocument();
		expect(countdown(2)).toBeNull();
		expect(joined(socket)).toEqual([1]);
	});

	it('mutes the picture only, so the text keeps its contrast', () => {
		const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css;
		expect(css).toMatch(/\.auction-card--over \.auction-card__image[^{]*\{[^}]*grayscale/);
		expect(css).not.toMatch(/\.auction-card--over\s*\{[^}]*(opacity|filter)/);
	});
});
