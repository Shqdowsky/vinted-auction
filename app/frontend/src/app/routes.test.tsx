import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderRoutes } from '../test/utils';
import { routes } from './routes';

describe('routes', () => {
	it.each([
		['/auctions', 'Live auctions'],
		['/auctions/5', 'Auction 5'],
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
