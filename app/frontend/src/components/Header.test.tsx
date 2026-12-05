import { resolve } from 'node:path';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { setupServer } from 'msw/node';
import * as sass from 'sass';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routes } from '../app/routes';
import { noAuctions, noNotifications } from '../test/handlers';
import { renderRoutes } from '../test/utils';

const server = setupServer(noAuctions, noNotifications);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterAll(() => server.close());

describe('Header', () => {
	it('shows the Vinted-style wordmark linking home', () => {
		renderRoutes(routes, '/login');
		expect(screen.getByRole('link', { name: /vinted/i })).toHaveAttribute('href', '/');
	});

	// CEO decision: no separate "Ending soon" link; Live auctions is enough (the sort dropdown reaches ending_soon).
	it('has the two extension nav buttons: All products and Live auctions, and no Ending soon link', () => {
		renderRoutes(routes);
		const nav = screen.getByRole('navigation', { name: 'Main' });
		expect(within(nav).getAllByRole('link')).toHaveLength(2);
		expect(within(nav).getByRole('link', { name: 'All products' })).toHaveAttribute('href', '/');
		expect(within(nav).getByRole('link', { name: 'Live auctions' })).toHaveAttribute('href', '/auctions');
		expect(screen.queryByRole('link', { name: /ending soon/i })).toBeNull();
	});

	it('has the nine category links in a second row, in order, with Vinted labels', () => {
		renderRoutes(routes);
		const bar = screen.getByRole('navigation', { name: 'Categories' });
		expect(within(bar).getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
			['Women', '/auctions?category=women'],
			['Men', '/auctions?category=men'],
			['Designer', '/auctions?category=designer'],
			['Kids', '/auctions?category=kids'],
			['Home', '/auctions?category=home'],
			['Electronics', '/auctions?category=electronics'],
			['Books & media', '/auctions?category=books_media'],
			['Hobbies & collectables', '/auctions?category=hobbies'],
			['Sports', '/auctions?category=sports'],
		]);
	});

	it('keeps the category row on one line that scrolls inside itself', () => {
		const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css;
		const row = /\.header__categories\s*\{[^}]*\}/.exec(css)?.[0];
		expect(row).toMatch(/overflow-x: auto;/);
		expect(row).toMatch(/white-space: nowrap;/);
	});

	it('submits the search to the live auctions page', async () => {
		const { router } = renderRoutes(routes, '/login');
		await userEvent.type(screen.getByRole('searchbox', { name: /search/i }), 'red jacket{enter}');
		expect(router.state.location.pathname).toBe('/auctions');
		expect(router.state.location.search).toBe('?q=red+jacket');
	});

	it('shows Sign up, Log in and Sell now when logged out, without the bell', () => {
		renderRoutes(routes);
		expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
		expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/register');
		expect(screen.getByRole('link', { name: 'Sell now' })).toHaveAttribute('href', '/sell');
		expect(screen.queryByRole('button', { name: /account menu/i })).not.toBeInTheDocument();
		expect(screen.queryByRole('button', { name: /notifications/i })).not.toBeInTheDocument();
	});

	it('shows a language switch where Lithuanian is disabled', async () => {
		renderRoutes(routes);
		await userEvent.click(screen.getByRole('button', { name: /language/i }));
		const menu = screen.getByRole('menu', { name: /language/i });
		expect(within(menu).getByRole('menuitemradio', { name: 'English' })).toBeChecked();
		expect(within(menu).getByRole('menuitemradio', { name: 'Lietuvių' })).toBeDisabled();
	});

	it('shows the bell and avatar menu when logged in, and logs out', async () => {
		const { store, router } = renderRoutes(routes, '/', { loggedIn: true });
		expect(screen.queryByRole('link', { name: 'Log in' })).not.toBeInTheDocument();
		expect(screen.getByRole('button', { name: /notifications/i })).toBeInTheDocument();
		await userEvent.click(screen.getByRole('button', { name: /account menu/i }));
		const menu = screen.getByRole('menu', { name: /account/i });
		expect(within(menu).getByRole('menuitem', { name: 'Profile' })).toHaveAttribute('href', '/users/3');
		expect(within(menu).getByRole('menuitem', { name: 'My bids' })).toHaveAttribute('href', '/me/bids');
		expect(within(menu).getByRole('menuitem', { name: 'My auctions' })).toHaveAttribute('href', '/me/auctions');
		await userEvent.click(within(menu).getByRole('menuitem', { name: 'Log out' }));
		expect(store.getState().auth.token).toBeNull();
		expect(router.state.location.pathname).toBe('/');
		expect(screen.getByRole('link', { name: 'Log in' })).toBeInTheDocument();
	});

	it('closes the menu on Escape', async () => {
		renderRoutes(routes, '/', { loggedIn: true });
		await userEvent.click(screen.getByRole('button', { name: /account menu/i }));
		await userEvent.keyboard('{Escape}');
		expect(screen.queryByRole('menu')).not.toBeInTheDocument();
	});
});

describe('protected routes', () => {
	it.each(['/me/bids', '/me/auctions', '/sell'])('redirects %s to /login when logged out', (path) => {
		const { router } = renderRoutes(routes, path);
		expect(router.state.location.pathname).toBe('/login');
	});

	it.each([
		['/me/bids', 'My bids'],
		['/me/auctions', 'My auctions'],
		['/sell', 'Sell'],
	])('renders %s when logged in', (path, heading) => {
		renderRoutes(routes, path, { loggedIn: true });
		expect(screen.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
	});
});
