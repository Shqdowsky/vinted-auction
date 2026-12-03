import { resolve } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import * as sass from 'sass';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS, type AuctionDetail, type Bid, type BidNewPayload } from '@auction/shared';
import { liveStart } from '../features/live/liveActions';
import { formatDate } from '../lib/format';
import { API_URL } from '../lib/config';
import { lastSocket, resetSockets } from '../test/fakeSocket';
import { renderRoutes, testUser } from '../test/utils';
import { AuctionPage } from './AuctionPage';

vi.mock('socket.io-client', () => import('../test/fakeSocket'));

const HOUR = 3_600_000;
const endsAt = new Date(Date.now() + 2 * HOUR + 30 * 60_000).toISOString(); // stays "2h 2xm"
const extended = new Date(Date.now() + 5 * HOUR + 30 * 60_000).toISOString(); // stays "5h 2xm"
const ME = testUser.id;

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

const restBid = (id: number, amount: number, name: string): Bid => ({
	id,
	auctionId: 7,
	amount,
	createdAt: '2026-11-30T11:00:00.000Z',
	user: { id: 40 + id, name, avatar: null },
});

const bidNew = (bidCount: number, amount: number, name: string, over: Partial<BidNewPayload> = {}): BidNewPayload => ({
	auctionId: 7,
	amount,
	bidder: { id: 60 + bidCount, name, avatar: null },
	bidCount,
	endsAt,
	...over,
});

const server = setupServer();
let auction: AuctionDetail;
let bids: Bid[];
let total: number | undefined;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	resetSockets();
	auction = detail();
	bids = [restBid(2, 1500, 'Cleo'), restBid(1, 1200, 'Dana')];
	total = undefined;
	server.use(
		http.get(`${API_URL}/auctions/:id`, ({ params }) => HttpResponse.json({ auction: { ...auction, id: Number(params.id) } })),
		http.get(`${API_URL}/auctions/:id/bids`, () => HttpResponse.json({ items: bids, page: 1, pageSize: 20, total: total ?? bids.length })),
	);
});
afterEach(() => {
	vi.useRealTimers();
	server.resetHandlers();
});
afterAll(() => server.close());

/** Renders the page with the app's socket running against the fake, and waits for both REST answers. */
async function openPage(opts: { loggedIn?: boolean; path?: string } = {}) {
	const view = renderRoutes(
		[
			{ path: '/auctions/:id', element: <AuctionPage /> },
			{ path: '/auctions', element: <p>list page</p> },
		],
		opts.path ?? '/auctions/7',
		{ loggedIn: opts.loggedIn },
	);
	act(() => void view.store.dispatch(liveStart()));
	const socket = lastSocket();
	act(() => socket.open());
	await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
	const history = screen.getByRole('region', { name: 'Bid history' });
	if (bids.length) await within(history).findAllByRole('listitem');
	await waitFor(() => expect(view.store.getState().live.auctions[7]?.values).toBeTruthy());
	return { ...view, socket };
}

const info = () => screen.getByRole('region', { name: 'Auction details' });
const fact = (label: string) => within(info()).getByText(label).nextSibling as HTMLElement;
const rows = () => within(screen.getByRole('region', { name: 'Bid history' })).getAllByRole('listitem');
const rowUsers = () => rows().map((r) => r.querySelector('.bid-list__user')?.textContent);
const announcer = () => screen.getByTestId('live-announcer');
const badge = () => screen.queryByTestId('leader-badge');

describe('room', () => {
	it('is joined on mount and left on unmount', async () => {
		const { socket, unmount } = await openPage();
		expect(socket.roomsSent(SOCKET_EVENTS.auctionJoin)).toEqual([7]);
		expect(socket.roomsSent(SOCKET_EVENTS.auctionLeave)).toEqual([]);
		unmount();
		expect(socket.roomsSent(SOCKET_EVENTS.auctionLeave)).toEqual([7]);
	});

	it('changes with the auction id', async () => {
		const { socket, router } = await openPage();
		await act(() => router.navigate('/auctions/8'));
		expect(socket.roomsSent(SOCKET_EVENTS.auctionLeave)).toEqual([7]);
		expect(socket.roomsSent(SOCKET_EVENTS.auctionJoin)).toEqual([7, 8]);
	});

	it('is not joined for an invalid id', () => {
		const { store } = renderRoutes([{ path: '/auctions/:id', element: <AuctionPage /> }], '/auctions/abc');
		act(() => void store.dispatch(liveStart()));
		act(() => lastSocket().open());
		expect(lastSocket().sent).toEqual([]);
	});
});

describe('live values', () => {
	it('moves price, bid count, hint and countdown without a reload', async () => {
		const { socket } = await openPage();
		expect(fact('Current price')).toHaveTextContent('€15.00');
		expect(fact('Bids')).toHaveTextContent('2');
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli', { endsAt: extended })));
		expect(fact('Current price')).toHaveTextContent('€18.00');
		expect(fact('Bids')).toHaveTextContent('3');
		expect(fact('Time left')).toHaveTextContent(/^5h 2\dm/);
		expect(fact('Ends')).toHaveTextContent(formatDate(extended));
		const panel = screen.getByRole('region', { name: 'Place a bid' });
		expect(within(panel).getByText('Minimum bid: €18.50')).toBeInTheDocument();
	});

	it('applies two quick events in order, and a late older one does not move back', async () => {
		const { socket } = await openPage();
		act(() => {
			socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli'));
			socket.server(SOCKET_EVENTS.bidNew, bidNew(4, 2000, 'Fay'));
		});
		expect(fact('Current price')).toHaveTextContent('€20.00');
		expect(rowUsers()).toEqual(['Fay', 'Eli', 'Cleo', 'Dana']);
		act(() => {
			socket.server(SOCKET_EVENTS.bidNew, bidNew(6, 2400, 'Hal'));
			socket.server(SOCKET_EVENTS.bidNew, bidNew(5, 2200, 'Gus'));
		});
		expect(fact('Current price')).toHaveTextContent('€24.00');
		expect(fact('Bids')).toHaveTextContent('6');
		expect(rowUsers()).toEqual(['Hal', 'Gus', 'Fay', 'Eli', 'Cleo', 'Dana']);
	});

	it('ignores events of other auctions', async () => {
		const { socket } = await openPage();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(9, 9000, 'Eli', { auctionId: 99 })));
		expect(fact('Current price')).toHaveTextContent('€15.00');
		expect(rows()).toHaveLength(2);
	});

	it('is fetched again when the page is opened again, so bids missed in between show', async () => {
		const { router } = await openPage();
		await act(() => router.navigate('/auctions'));
		auction = detail({ currentPrice: 2600, bidCount: 8 });
		bids = [restBid(8, 2600, 'Ivy'), ...bids];
		await act(() => router.navigate('/auctions/7'));
		await waitFor(() => expect(fact('Current price')).toHaveTextContent('€26.00'));
		await waitFor(() => expect(rowUsers()[0]).toBe('Ivy'));
	});
});

describe('bid history', () => {
	it('puts a new bid on top once, even when it is repeated', async () => {
		const { socket } = await openPage();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		expect(rowUsers()).toEqual(['Eli', 'Cleo', 'Dana']);
		expect(rows()[0]).toHaveTextContent('€18.00');
	});

	it('does not duplicate a live bid the server page already has', async () => {
		const { socket } = await openPage();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(2, 1500, 'Cleo')));
		expect(rowUsers()).toEqual(['Cleo', 'Dana']);
	});

	it('shows the first live bid of an auction that had none', async () => {
		auction = detail({ bidCount: 0, currentPrice: 1000, leaderId: null });
		bids = [];
		const { socket } = await openPage();
		expect(await screen.findByText('No bids yet')).toBeInTheDocument();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(1, 1000, 'Eli')));
		expect(rowUsers()).toEqual(['Eli']);
		expect(screen.queryByText('No bids yet')).toBeNull();
	});

	it('keeps a page at 20 rows and still paginates from the server', async () => {
		bids = Array.from({ length: 20 }, (_, i) => restBid(20 - i, 3000 - i * 50, `Old ${20 - i}`));
		total = 20;
		auction = detail({ bidCount: 20, currentPrice: 3000 });
		const { socket } = await openPage();
		expect(screen.queryByText(/^Page /)).toBeNull();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(21, 3100, 'Eli')));
		expect(rows()).toHaveLength(20);
		expect(rowUsers()[0]).toBe('Eli');
		expect(screen.getByText('Page 1 of 2')).toBeInTheDocument();
	});
});

describe('leader badge', () => {
	it('"You\'re winning" for the leader, "You were outbid" when someone else takes over', async () => {
		auction = detail({ leaderId: ME });
		const { socket } = await openPage({ loggedIn: true });
		act(() => lastSocket().open());
		expect(badge()).toHaveTextContent("You're winning");
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		expect(badge()).toHaveTextContent('You were outbid');
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(4, 2000, 'Anna', { bidder: { id: ME, name: 'Anna', avatar: null } })));
		expect(badge()).toHaveTextContent("You're winning");
	});

	it('"You were outbid" after bid:outbid', async () => {
		const { socket } = await openPage({ loggedIn: true });
		expect(badge()).toBeNull();
		act(() => socket.server(SOCKET_EVENTS.bidOutbid, { auctionId: 7, title: 'Denim jacket', amount: 1500, bidder: { id: 5, name: 'Cleo', avatar: null } }));
		expect(badge()).toHaveTextContent('You were outbid');
	});

	it('is never shown to anonymous visitors', async () => {
		auction = detail({ leaderId: ME });
		const { socket } = await openPage();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		expect(badge()).toBeNull();
	});
});

describe('time extended', () => {
	const flash = () => screen.queryByText('Time extended');

	it('flashes when the end time moves later, then goes away', async () => {
		const { socket } = await openPage();
		expect(flash()).toBeNull();
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		expect(flash()).toBeNull();
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(4, 2000, 'Fay', { endsAt: extended })));
		expect(flash()).toBeInTheDocument();
		expect(flash()?.closest('[role="status"]')).not.toBeNull();
		act(() => void vi.advanceTimersByTime(6000));
		expect(flash()).toBeNull();
	});

	it('does not flash again for an extension seen long ago', async () => {
		const { socket, router } = await openPage();
		vi.useFakeTimers({ toFake: ['Date'], now: Date.now() - 60_000 });
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli', { endsAt: extended })));
		await act(() => router.navigate('/auctions'));
		vi.useRealTimers();
		auction = detail({ currentPrice: 1800, bidCount: 3, endsAt: extended });
		await act(() => router.navigate('/auctions/7'));
		await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
		expect(flash()).toBeNull();
	});

	it('does not animate for people who prefer reduced motion', () => {
		const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css;
		expect(css).toMatch(/\.time-extended\s*\{[^}]*animation:/);
		expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.time-extended\s*\{\s*animation: none;/);
	});
});

describe('announcements', () => {
	it('announces price and leader changes politely, never the countdown', async () => {
		auction = detail({ leaderId: ME });
		const { socket } = await openPage({ loggedIn: true });
		expect(announcer()).toHaveAttribute('aria-live', 'polite');
		expect(announcer()).toBeEmptyDOMElement(); // nothing has changed yet
		act(() => socket.server(SOCKET_EVENTS.bidNew, bidNew(3, 1800, 'Eli')));
		expect(announcer()).toHaveTextContent('Current price €18.00, 3 bids. You were outbid.');
		expect(announcer().querySelector('time')).toBeNull();
		for (const timer of document.querySelectorAll('.countdown')) expect(timer.closest('[aria-live], [role="status"]')).toBeNull();
	});
});
