import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { delay, http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGE_SIZE, SOCKET_EVENTS, type Notification, type NotificationType } from '@auction/shared';
import { loggedOut, setCredentials } from '../features/auth/authSlice';
import { liveStart } from '../features/live/liveActions';
import { API_URL } from '../lib/config';
import { formatDate } from '../lib/format';
import { lastSocket, resetSockets } from '../test/fakeSocket';
import { renderRoutes, testUser } from '../test/utils';
import { Layout } from './Layout';

vi.mock('socket.io-client', () => import('../test/fakeSocket'));

const note = (id: number, over: Partial<Notification> = {}): Notification => ({
	id,
	type: 'outbid',
	auctionId: 100 + id,
	read: false,
	createdAt: '2026-12-03T11:00:00.000Z',
	auction: { id: 100 + id, title: `Item ${id}`, image: `/uploads/${id}.png` },
	...over,
});

const server = setupServer();
let items: Notification[];
let unread: number | undefined;
let fetches: string[];
let reads: number[];
let readAlls: number;
const unreadCount = () => unread ?? items.filter((n) => !n.read).length;

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => {
	resetSockets();
	items = [note(2), note(1, { read: true, type: 'won' })];
	unread = undefined;
	fetches = [];
	reads = [];
	readAlls = 0;
	server.use(
		http.get(`${API_URL}/notifications`, ({ request }) => {
			fetches.push(request.headers.get('Authorization') ?? '');
			return HttpResponse.json({ items, page: 1, pageSize: PAGE_SIZE, total: items.length, unreadCount: unreadCount() });
		}),
		http.post(`${API_URL}/notifications/read-all`, () => {
			readAlls += 1;
			items = items.map((n) => ({ ...n, read: true }));
			unread = undefined;
			return HttpResponse.json({ unreadCount: 0 });
		}),
		http.post(`${API_URL}/notifications/:id/read`, ({ params }) => {
			const id = Number(params.id);
			reads.push(id);
			items = items.map((n) => (n.id === id ? { ...n, read: true } : n));
			return HttpResponse.json({ notification: items.find((n) => n.id === id), unreadCount: unreadCount() });
		}),
	);
});
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function open(opts: { loggedIn?: boolean } = { loggedIn: true }) {
	return renderRoutes(
		[
			{
				element: <Layout />,
				children: [
					{ path: '/', element: <p>home page</p> },
					{ path: '/auctions/:id', element: <p>auction page</p> },
				],
			},
		],
		'/',
		opts,
	);
}

const bell = () => screen.getByRole('button', { name: /^Notifications/ });
const panel = () => screen.getByRole('region', { name: 'Notifications' });
const entries = () => within(panel()).getAllByRole('listitem');
const count = () => screen.queryByTestId('bell-count');
const loaded = (name = 'Notifications, 1 unread') => screen.findByRole('button', { name });

describe('badge', () => {
	it('shows the unread count and names it on the button', async () => {
		open();
		await loaded();
		expect(count()).toHaveTextContent('1');
	});

	it('is hidden when nothing is unread', async () => {
		items = [note(1, { read: true })];
		open();
		await waitFor(() => expect(fetches).toHaveLength(1));
		expect(bell()).toHaveAccessibleName('Notifications');
		expect(count()).toBeNull();
	});

	it.each([
		[99, '99'],
		[100, '99+'],
		[250, '99+'],
	])('shows %i unread as %s', async (n, shown) => {
		unread = n;
		open();
		await loaded(`Notifications, ${n} unread`);
		expect(count()).toHaveTextContent(shown);
	});

	it('does not exist and nothing is fetched when logged out', async () => {
		open({});
		await delay(20);
		expect(screen.queryByRole('button', { name: /notifications/i })).toBeNull();
		expect(fetches).toEqual([]);
	});
});

describe('dropdown', () => {
	it('lists title, image, message, time and the unread state', async () => {
		open();
		await loaded();
		expect(bell()).toHaveAttribute('aria-expanded', 'false');
		await userEvent.click(bell());
		expect(bell()).toHaveAttribute('aria-expanded', 'true');
		const [first, second] = entries() as [HTMLElement, HTMLElement];
		expect(within(first).getByRole('link')).toHaveAttribute('href', '/auctions/102');
		expect(first).toHaveTextContent('Item 2');
		expect(first).toHaveTextContent('You were outbid');
		expect(first).toHaveTextContent(formatDate('2026-12-03T11:00:00.000Z'));
		expect(first.querySelector('img')).toHaveAttribute('src', `${API_URL}/uploads/2.png`);
		expect(within(first).getByText('Unread.')).toBeInTheDocument();
		expect(first.querySelector('.notification--unread')).not.toBeNull();
		expect(within(second).queryByText('Unread.')).toBeNull();
		expect(second.querySelector('.notification--unread')).toBeNull();
	});

	it.each<[NotificationType, string]>([
		['outbid', 'You were outbid'],
		['won', 'You won this auction'],
		['sold', 'Your item was sold'],
		['unsold', 'Your auction ended without bids'],
	])('has a message for %s', async (type, message) => {
		items = [note(1, { type, auction: { id: 101, title: 'Item 1', image: null } })];
		open();
		await loaded();
		await userEvent.click(bell());
		expect(entries()[0]).toHaveTextContent(message);
		expect(entries()[0]?.querySelector('img')).toBeNull();
	});

	it('shows the latest 20 only', async () => {
		items = Array.from({ length: 25 }, (_, i) => note(25 - i));
		open();
		await loaded('Notifications, 25 unread');
		await userEvent.click(bell());
		expect(entries()).toHaveLength(PAGE_SIZE);
		expect(entries()[0]).toHaveTextContent('Item 25');
	});

	it('has an empty state', async () => {
		items = [];
		open();
		await userEvent.click(bell());
		expect(await within(panel()).findByText('No notifications yet')).toBeInTheDocument();
		expect(within(panel()).getByRole('button', { name: 'Mark all read' })).toBeDisabled();
	});

	it('has a loading state', async () => {
		server.use(http.get(`${API_URL}/notifications`, () => delay('infinite')));
		open();
		await userEvent.click(bell());
		expect(within(panel()).getByRole('status')).toHaveTextContent('Loading notifications…');
	});

	it('shows a failed load with a retry', async () => {
		server.use(http.get(`${API_URL}/notifications`, () => HttpResponse.json({ error: 'internal_error' }, { status: 500 }), { once: true }));
		open();
		await userEvent.click(bell());
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Something went wrong');
		await userEvent.click(within(panel()).getByRole('button', { name: 'Retry' }));
		expect(await within(panel()).findAllByRole('listitem')).toHaveLength(2);
	});
});

describe('reading', () => {
	it('marks the clicked one read and opens its auction', async () => {
		const { router } = open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('link', { name: /Item 2/ }));
		expect(router.state.location.pathname).toBe('/auctions/102');
		expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
		await waitFor(() => expect(count()).toBeNull());
		expect(reads).toEqual([2]);
	});

	it('does not mark an already read one again', async () => {
		const { router } = open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('link', { name: /Item 1/ }));
		expect(router.state.location.pathname).toBe('/auctions/101');
		await delay(20);
		expect(reads).toEqual([]);
	});

	it('marks all read', async () => {
		items = [note(3), note(2)];
		open();
		await loaded('Notifications, 2 unread');
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('button', { name: 'Mark all read' }));
		await waitFor(() => expect(count()).toBeNull());
		expect(readAlls).toBe(1);
		expect(within(panel()).queryByText('Unread.')).toBeNull();
		expect(within(panel()).getByRole('button', { name: 'Mark all read' })).toBeDisabled();
	});

	it('reports a failed "Mark all read" and keeps the badge', async () => {
		server.use(http.post(`${API_URL}/notifications/read-all`, () => HttpResponse.json({ error: 'internal_error' }, { status: 500 })));
		open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('button', { name: 'Mark all read' }));
		expect(await within(panel()).findByRole('alert')).toHaveTextContent('Something went wrong');
		expect(count()).toHaveTextContent('1');
	});
});

describe('live', () => {
	function openLive() {
		const view = open();
		act(() => void view.store.dispatch(liveStart()));
		return { ...view, socket: lastSocket() };
	}

	it('updates badge and list on notification:new', async () => {
		const { socket } = openLive();
		await loaded();
		await userEvent.click(bell());
		const fresh = note(3, { type: 'sold' });
		items = [fresh, ...items];
		act(() => socket.server(SOCKET_EVENTS.notificationNew, { notification: fresh, unreadCount: 2 }));
		await loaded('Notifications, 2 unread');
		expect(entries()[0]).toHaveTextContent('Your item was sold');
	});

	it('keeps the list when a refresh fails, says so, and retries', async () => {
		const { socket } = openLive();
		await loaded();
		await userEvent.click(bell());
		server.use(http.get(`${API_URL}/notifications`, () => HttpResponse.json({ error: 'internal_error' }, { status: 500 }), { once: true }));
		items = [note(3), ...items];
		act(() => socket.server(SOCKET_EVENTS.notificationNew, { notification: items[0], unreadCount: 2 }));
		expect(await within(panel()).findByRole('alert')).toHaveTextContent("Couldn't refresh");
		expect(entries()).toHaveLength(2);
		await userEvent.click(within(panel()).getByRole('button', { name: 'Retry' }));
		await waitFor(() => expect(entries()).toHaveLength(3));
		expect(within(panel()).queryByRole('alert')).toBeNull();
	});

	it('refetches after a reconnect', async () => {
		const { socket } = openLive();
		await loaded();
		act(() => socket.open());
		act(() => socket.drop());
		items = [note(4), ...items];
		act(() => socket.open());
		await loaded('Notifications, 2 unread');
	});

	it('fetches after a login', async () => {
		const { store } = open({});
		act(() => void store.dispatch(setCredentials({ user: testUser, token: 'later' })));
		await loaded();
		expect(fetches).toEqual(['Bearer later']);
	});
});

describe('another user', () => {
	const stored = (store: ReturnType<typeof open>['store']) => JSON.stringify(store.getState());

	it('finds nothing of the previous one after logout', async () => {
		const { store } = open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('button', { name: 'Mark all read' }));
		await waitFor(() => expect(readAlls).toBe(1));
		act(() => void store.dispatch(loggedOut()));
		expect(screen.queryByText('Item 2')).toBeNull();
		await waitFor(() => expect(stored(store)).not.toContain('Item 2'));
	});

	it('finds nothing of the previous one after a change of user, even while their own list loads', async () => {
		const { store } = open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(within(panel()).getByRole('link', { name: /Item 2/ }));
		await userEvent.click(bell());
		server.use(http.get(`${API_URL}/notifications`, () => delay('infinite')));
		act(() => void store.dispatch(setCredentials({ user: { ...testUser, id: 4, name: 'Ben' }, token: 'ben' })));
		expect(screen.queryByText('Item 2')).toBeNull();
		expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
		expect(count()).toBeNull();
		await waitFor(() => expect(stored(store)).not.toContain('Item 2'));
	});

	it('drops an answer that arrives after logout', async () => {
		let answered = false;
		server.use(
			http.get(`${API_URL}/notifications`, async () => {
				await delay(40);
				answered = true;
				return HttpResponse.json({ items, page: 1, pageSize: PAGE_SIZE, total: 2, unreadCount: 1 });
			}),
		);
		const { store } = open();
		act(() => void store.dispatch(loggedOut()));
		await waitFor(() => expect(answered).toBe(true));
		await delay(30);
		expect(stored(store)).not.toContain('Item 2');
	});
});

describe('keyboard', () => {
	it('opens with Enter, tabs into the list, and Escape closes and gives the focus back', async () => {
		open();
		await loaded();
		bell().focus();
		await userEvent.keyboard('{Enter}');
		await userEvent.tab();
		expect(within(panel()).getByRole('button', { name: 'Mark all read' })).toHaveFocus();
		await userEvent.tab();
		expect(within(panel()).getByRole('link', { name: /Item 2/ })).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
		expect(bell()).toHaveFocus();
	});

	it('closes on a click outside', async () => {
		open();
		await loaded();
		await userEvent.click(bell());
		await userEvent.click(screen.getByText('home page'));
		expect(screen.queryByRole('region', { name: 'Notifications' })).toBeNull();
	});
});
