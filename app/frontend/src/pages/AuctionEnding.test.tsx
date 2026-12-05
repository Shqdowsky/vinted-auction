import { resolve } from 'node:path';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import * as sass from 'sass';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOCKET_EVENTS, type AuctionDetail, type AuctionEndedPayload, type BidOutbidPayload } from '@auction/shared';
import { Layout } from '../components/Layout';
import { loggedOut } from '../features/auth/authSlice';
import { liveStart } from '../features/live/liveActions';
import { API_URL } from '../lib/config';
import { lastSocket, resetSockets } from '../test/fakeSocket';
import { noNotifications } from '../test/handlers';
import { renderRoutes, testUser } from '../test/utils';
import { AuctionPage } from './AuctionPage';

vi.mock('socket.io-client', () => import('../test/fakeSocket'));

const HOUR = 3_600_000;
const later = () => new Date(Date.now() + 2 * HOUR).toISOString();
const winner = { id: 9, name: 'Cleo', avatar: null };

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
		endsAt: later(),
		createdAt: '2026-11-27T10:00:00.000Z',
		leaderId: 5,
		winner: null,
		finalPrice: null,
		seller: { id: 2, name: 'Bob', avatar: null, memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 3 },
		serverTime: new Date().toISOString(),
		...over,
	};
}

const sold: AuctionEndedPayload = { auctionId: 7, status: 'ended', winner, finalPrice: 1800 };
const unsold: AuctionEndedPayload = { auctionId: 7, status: 'unsold', winner: null, finalPrice: null };
const outbid = (over: Partial<BidOutbidPayload> = {}): BidOutbidPayload => ({ auctionId: 7, title: 'Denim jacket', amount: 1800, bidder: winner, ...over });

const server = setupServer();
let auction: AuctionDetail;
let detailFetches: number;
let bidFetches: number;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	resetSockets();
	auction = detail();
	detailFetches = 0;
	bidFetches = 0;
	server.use(
		noNotifications,
		http.get(`${API_URL}/auctions/:id`, ({ params }) => {
			detailFetches += 1;
			return HttpResponse.json({ auction: { ...auction, id: Number(params.id), serverTime: new Date().toISOString() } });
		}),
		http.get(`${API_URL}/auctions/:id/bids`, () => {
			bidFetches += 1;
			return HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 });
		}),
	);
});
afterEach(() => {
	vi.useRealTimers();
	server.resetHandlers();
});
afterAll(() => server.close());

async function openPage(opts: { loggedIn?: boolean } = {}) {
	const view = renderRoutes(
		[
			{
				element: <Layout />,
				children: [
					{ path: '/auctions/:id', element: <AuctionPage /> },
					{ path: '/elsewhere', element: <p>elsewhere</p> },
				],
			},
		],
		'/auctions/7',
		opts,
	);
	act(() => void view.store.dispatch(liveStart()));
	const socket = lastSocket();
	act(() => socket.open());
	await screen.findByRole('heading', { level: 1, name: 'Denim jacket' });
	await waitFor(() => expect(view.store.getState().live.auctions[7]?.values).toBeTruthy());
	return { ...view, socket };
}

/** The server has closed the auction: REST says so from now on and the room hears it. */
function end(socket: ReturnType<typeof lastSocket>, payload: AuctionEndedPayload) {
	auction = { ...auction, status: payload.status, winner: payload.winner, finalPrice: payload.finalPrice, currentPrice: payload.finalPrice ?? auction.currentPrice };
	act(() => socket.server(SOCKET_EVENTS.auctionEnded, payload));
}

const info = () => screen.getByRole('region', { name: 'Auction details' });
const fact = (label: string) => within(info()).getByText(label).nextSibling as HTMLElement;
const panel = () => screen.getByRole('region', { name: 'Place a bid' });
const submit = () => within(panel()).getByRole('button', { name: 'Place bid' });
const toast = () => screen.queryByTestId('outbid-toast');
const announcer = () => screen.getByTestId('live-announcer');

describe('auction:ended on the open page', () => {
	it('shows winner and final price without a reload and disables bidding with the reason', async () => {
		const { socket } = await openPage({ loggedIn: true });
		expect(submit()).toBeEnabled();
		// The refetch is held back, so what shows now comes from the event alone.
		server.use(http.get(`${API_URL}/auctions/:id`, () => new Promise<never>(() => {})));
		act(() => socket.server(SOCKET_EVENTS.auctionEnded, sold));
		expect(fact('Status')).toHaveTextContent('Ended');
		expect(fact('Winner')).toHaveTextContent('Cleo');
		expect(fact('Final price')).toHaveTextContent('€18.00');
		expect(fact('Current price')).toHaveTextContent('€18.00');
		expect(within(info()).queryByText('Time left')).toBeNull();
		expect(submit()).toBeDisabled();
		expect(within(panel()).getByText('This auction has ended.')).toBeInTheDocument();
		expect(screen.queryByText('You won')).toBeNull();
		expect(announcer()).toHaveTextContent('Auction ended. Sold to Cleo for €18.00.');
	});

	it('shows unsold', async () => {
		auction = detail({ bidCount: 0, currentPrice: 1000, leaderId: null });
		const { socket } = await openPage({ loggedIn: true });
		end(socket, unsold);
		expect(fact('Status')).toHaveTextContent('Unsold');
		expect(screen.getByText('No bids, unsold')).toBeInTheDocument();
		expect(within(info()).queryByText('Winner')).toBeNull();
		expect(submit()).toBeDisabled();
		expect(within(panel()).getByText('This auction ended without bids.')).toBeInTheDocument();
		expect(announcer()).toHaveTextContent('Auction ended without bids.');
	});

	it('tells the winner "You won" instead of the leader badge', async () => {
		auction = detail({ leaderId: testUser.id });
		const { socket } = await openPage({ loggedIn: true });
		expect(screen.getByTestId('leader-badge')).toHaveTextContent("You're winning");
		end(socket, { ...sold, winner: { ...winner, id: testUser.id, name: 'Anna' } });
		expect(screen.getByTestId('leader-badge')).toHaveTextContent('You won');
		expect(announcer()).toHaveTextContent('Auction ended. You won it for €18.00.');
	});

	it('fetches the auction again', async () => {
		const { socket } = await openPage();
		expect(detailFetches).toBe(1);
		end(socket, sold);
		await waitFor(() => expect(detailFetches).toBe(2));
	});

	it('fetches the bid history again', async () => {
		const { socket } = await openPage();
		await waitFor(() => expect(bidFetches).toBe(1));
		end(socket, sold);
		await waitFor(() => expect(bidFetches).toBe(2));
	});

	it('drops cached auction lists', async () => {
		const { socket, store } = await openPage();
		server.use(http.get(`${API_URL}/auctions`, () => HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 })));
		const { auctionsApi } = await import('../features/auctions/auctionsApi');
		const list = store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		await list;
		list.unsubscribe();
		expect(auctionsApi.endpoints.getAuctions.select({})(store.getState()).data).toBeDefined();
		end(socket, sold);
		await waitFor(() => expect(auctionsApi.endpoints.getAuctions.select({})(store.getState()).data).toBeUndefined());
	});

	it('ignores another auction', async () => {
		const { socket } = await openPage();
		act(() => socket.server(SOCKET_EVENTS.auctionEnded, { ...sold, auctionId: 99 }));
		expect(fact('Status')).toHaveTextContent('Active');
		expect(detailFetches).toBe(1);
	});
});

describe('ended and unsold page', () => {
	const statusBadge = () => screen.queryByTestId('status-badge');
	const page = () => screen.getByRole('main');

	it.each([
		['ended', 'Sold', { winner, finalPrice: 1800, currentPrice: 1800 }],
		['unsold', 'Unsold', { bidCount: 0, leaderId: null }],
	] as const)('from REST (%s): badge, muted look, no countdown', async (status, label, over) => {
		auction = detail({ status, endsAt: '2026-11-30T10:00:00.000Z', ...over });
		await openPage();
		expect(statusBadge()).toHaveTextContent(label);
		expect(statusBadge()).toHaveClass(`status-badge--${status}`);
		expect(page()).toHaveClass('auction--over');
		expect(page().querySelector('.countdown')).toBeNull();
		if (status === 'ended') expect(fact('Final price')).toHaveTextContent('€18.00');
		else expect(screen.getByText('No bids, unsold')).toBeInTheDocument();
	});

	it.each([
		['Sold', sold],
		['Unsold', unsold],
	] as const)('live (%s): the page turns into the finished one', async (label, payload) => {
		const { socket } = await openPage();
		expect(statusBadge()).toBeNull();
		expect(page()).not.toHaveClass('auction--over');
		end(socket, payload);
		expect(statusBadge()).toHaveTextContent(label);
		expect(page()).toHaveClass('auction--over');
		expect(page().querySelector('.countdown')).toBeNull();
	});

	it('mutes the pictures only', () => {
		const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css;
		expect(css).toMatch(/\.auction--over \.gallery img[^{]*\{[^}]*grayscale/);
		expect(css).not.toMatch(/\.auction--over\s*\{[^}]*(opacity|filter)/);
	});
});

describe('bid history of an auction that was already over', () => {
	it('is fetched once', async () => {
		auction = detail({ status: 'ended', winner, finalPrice: 1800 });
		await openPage();
		await new Promise((done) => setTimeout(done, 50));
		expect(bidFetches).toBe(1);
	});
});

describe('missed auction:ended', () => {
	/** Opens the page one minute before the end, then takes over the clock. */
	async function openEnding() {
		auction = detail({ endsAt: new Date(Date.now() + 60_000).toISOString() });
		const view = await openPage({ loggedIn: true });
		vi.useFakeTimers({ shouldAdvanceTime: true, now: Date.now() });
		// The countdown re-subscribes its interval under the fake clock.
		const endsAt = new Date(Date.now() + 2000).toISOString();
		act(() => view.socket.server(SOCKET_EVENTS.bidNew, { auctionId: 7, amount: 1600, bidder: winner, bidCount: 3, endsAt }));
		auction = { ...auction, endsAt, bidCount: 3, currentPrice: 1600, leaderId: winner.id };
		return view;
	}
	/** In small steps: `act` holds renders back until it returns, and effects started by one must see the time after it. */
	const pass = async (ms: number) => {
		for (let done = 0; done < ms; done += 500) await act(() => vi.advanceTimersByTimeAsync(500));
	};

	it('shows "Ending…" and no active form at zero, without deciding anything itself', async () => {
		await openEnding();
		await pass(3000);
		expect(fact('Time left')).toHaveTextContent('Ending…');
		expect(fact('Status')).toHaveTextContent('Active');
		expect(submit()).toBeDisabled();
		expect(within(panel()).getByText('Ending…')).toBeInTheDocument();
		expect(detailFetches).toBe(1);
	});

	it('fetches the auction about 5 s after zero and shows the result, then stops', async () => {
		await openEnding();
		await pass(6000);
		expect(detailFetches).toBe(1);
		auction = { ...auction, status: 'ended', winner, finalPrice: 1600 };
		await pass(2000);
		await waitFor(() => expect(fact('Status')).toHaveTextContent('Ended'));
		expect(fact('Final price')).toHaveTextContent('€16.00');
		await pass(30_000);
		expect(detailFetches).toBe(2);
	});

	it('tries 4 times, further apart each time, while the server still says active', async () => {
		await openEnding(); // zero after about 2 s
		await pass(8000); // 8 s
		await waitFor(() => expect(detailFetches).toBe(2));
		await pass(6000); // 14 s
		expect(detailFetches).toBe(2);
		await pass(5000); // 19 s
		await waitFor(() => expect(detailFetches).toBe(3));
		await pass(15_000); // 34 s
		expect(detailFetches).toBe(3);
		await pass(5000); // 39 s
		await waitFor(() => expect(detailFetches).toBe(4));
		await pass(35_000); // 74 s
		expect(detailFetches).toBe(4);
		await pass(6000); // 80 s
		await waitFor(() => expect(detailFetches).toBe(5));
		await pass(120_000);
		expect(detailFetches).toBe(5);
		expect(within(panel()).getByText('Ending…')).toBeInTheDocument();
	}, 30_000);

	it('shows the result a later try finds, and fetches the bid history again', async () => {
		await openEnding();
		await pass(8000);
		await waitFor(() => expect(detailFetches).toBe(2));
		const before = bidFetches;
		auction = { ...auction, status: 'ended', winner, finalPrice: 1600 };
		await pass(11_000);
		await waitFor(() => expect(fact('Status')).toHaveTextContent('Ended'));
		await waitFor(() => expect(bidFetches).toBe(before + 1));
		await pass(60_000);
		expect(detailFetches).toBe(3);
	}, 20_000);

	it('starts the tries over after an extension', async () => {
		const { socket } = await openEnding();
		await pass(8000);
		await waitFor(() => expect(detailFetches).toBe(2));
		const endsAt = new Date(Date.now() + 20_000).toISOString();
		auction = { ...auction, endsAt, bidCount: 4, currentPrice: 1700 };
		act(() => socket.server(SOCKET_EVENTS.bidNew, { auctionId: 7, amount: 1700, bidder: winner, bidCount: 4, endsAt }));
		await pass(23_000);
		expect(detailFetches).toBe(2);
		await pass(4000);
		await waitFor(() => expect(detailFetches).toBe(3));
		await pass(11_000);
		await waitFor(() => expect(detailFetches).toBe(4));
	}, 20_000);

	it('keeps the page when that fetch fails', async () => {
		await openEnding();
		server.use(http.get(`${API_URL}/auctions/:id`, () => HttpResponse.json({ error: 'internal_error' }, { status: 500 })));
		await pass(9000);
		await pass(1000);
		expect(screen.getByRole('heading', { level: 1, name: 'Denim jacket' })).toBeInTheDocument();
		expect(within(panel()).getByText('Ending…')).toBeInTheDocument();
	});

	it('returns to active on an extension, and watches the new end', async () => {
		const { socket } = await openEnding();
		await pass(4000);
		const endsAt = new Date(Date.now() + 20_000).toISOString();
		auction = { ...auction, endsAt, bidCount: 4, currentPrice: 1700 };
		act(() => socket.server(SOCKET_EVENTS.bidNew, { auctionId: 7, amount: 1700, bidder: winner, bidCount: 4, endsAt }));
		expect(submit()).toBeEnabled();
		expect(screen.queryByText('Ending…')).toBeNull();
		await pass(10_000);
		expect(detailFetches).toBe(1);
		await pass(20_000);
		await waitFor(() => expect(detailFetches).toBe(2));
	});

	it('does not fetch when the event arrives in time', async () => {
		const { socket } = await openEnding();
		await pass(3000);
		end(socket, sold);
		await waitFor(() => expect(detailFetches).toBe(2)); // the refetch of the event itself
		await pass(30_000);
		expect(detailFetches).toBe(2);
	});
});

describe('outbid toast', () => {
	const show = async (over: Partial<BidOutbidPayload> = {}) => {
		const view = await openPage({ loggedIn: true });
		act(() => view.socket.server(SOCKET_EVENTS.bidOutbid, outbid(over)));
		return view;
	};

	it('shows title, amount and a link, announced politely', async () => {
		await show();
		const box = toast() as HTMLElement;
		expect(box).toHaveTextContent('You were outbid on Denim jacket');
		expect(box).toHaveTextContent('€18.00');
		expect(within(box).getByRole('link', { name: 'View auction' })).toHaveAttribute('href', '/auctions/7');
		expect(box.closest('[role="status"]')).not.toBeNull();
	});

	it('has its live region on the page before anything happens', async () => {
		await openPage({ loggedIn: true });
		expect(screen.getByTestId('toast-region')).toHaveAttribute('role', 'status');
		expect(screen.getByTestId('toast-region')).toBeEmptyDOMElement();
	});

	it('opens the auction through the link and goes away', async () => {
		const { router } = await show({ auctionId: 8 });
		await userEvent.click(within(toast() as HTMLElement).getByRole('link', { name: 'View auction' }));
		expect(router.state.location.pathname).toBe('/auctions/8');
		expect(toast()).toBeNull();
	});

	it('can be dismissed', async () => {
		await show();
		await userEvent.click(within(toast() as HTMLElement).getByRole('button', { name: 'Dismiss' }));
		expect(toast()).toBeNull();
	});

	it('hides by itself after about 6 s', async () => {
		const { socket } = await openPage({ loggedIn: true });
		vi.useFakeTimers();
		act(() => socket.server(SOCKET_EVENTS.bidOutbid, outbid()));
		act(() => void vi.advanceTimersByTime(5500));
		expect(toast()).not.toBeNull();
		act(() => void vi.advanceTimersByTime(1000));
		expect(toast()).toBeNull();
	});

	it('keeps one toast: a newer outbid replaces it and gets its own 6 s', async () => {
		const { socket } = await openPage({ loggedIn: true });
		vi.useFakeTimers();
		act(() => socket.server(SOCKET_EVENTS.bidOutbid, outbid()));
		act(() => void vi.advanceTimersByTime(4000));
		for (const id of [8, 9, 10]) act(() => socket.server(SOCKET_EVENTS.bidOutbid, outbid({ auctionId: id, title: `Item ${id}` })));
		expect(screen.getAllByTestId('outbid-toast')).toHaveLength(1);
		expect(toast()).toHaveTextContent('Item 10');
		act(() => void vi.advanceTimersByTime(4000));
		expect(toast()).not.toBeNull();
		act(() => void vi.advanceTimersByTime(2500));
		expect(toast()).toBeNull();
	});

	it('appears for bid:outbid only', async () => {
		auction = detail({ leaderId: testUser.id });
		const { socket } = await openPage({ loggedIn: true });
		act(() => socket.server(SOCKET_EVENTS.bidNew, { auctionId: 7, amount: 1800, bidder: winner, bidCount: 3, endsAt: auction.endsAt }));
		act(() => socket.server(SOCKET_EVENTS.notificationNew, { notification: {}, unreadCount: 1 }));
		end(socket, sold);
		expect(toast()).toBeNull();
	});

	it('disappears on logout', async () => {
		const { store } = await show();
		act(() => void store.dispatch(loggedOut()));
		expect(toast()).toBeNull();
	});

	it('sits at the top on a phone, clear of the bid button, and does not animate with reduced motion', () => {
		const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css;
		expect(css).toMatch(/@media \(max-width: 900px\)\s*\{\s*\.toast-region\s*\{[^}]*top: 8px;[^}]*bottom: auto;/);
		expect(css).toMatch(/\.toast\s*\{[^}]*animation:/);
		expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.toast\s*\{\s*animation: none;/);
	});
});
