import { screen } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { noAuctions, noNotifications } from '../test/handlers';
import { renderRoutes } from '../test/utils';
import { routes } from './routes';

const server = setupServer(noAuctions, noNotifications);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

describe('routes', () => {
	it.each([
		['/auctions', 'Live auctions'],
		['/users/7', 'User 7'],
		['/me/bids', 'My bids'],
		['/me/auctions', 'My auctions'],
		['/sell', 'Sell'],
	])('renders a placeholder heading for %s', (path, heading) => {
		renderRoutes(routes, path, { loggedIn: true });
		expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
	});

	it('shows a "coming soon" label on the All products page', () => {
		renderRoutes(routes, '/');
		expect(screen.getByRole('heading', { level: 1, name: 'All products' })).toBeInTheDocument();
		expect(screen.getByText('Products coming soon')).toBeInTheDocument();
	});

	it.each([
		['/login', 'Log in'],
		['/register', 'Sign up'],
	])('renders the %s page when logged out', (path, heading) => {
		renderRoutes(routes, path);
		expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
	});
});
