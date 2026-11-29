import { render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router-dom';
import type { UserSelf } from '@auction/shared';
import { providerFuture, routerFuture } from '../app/routerFuture';
import { makeStore } from '../app/store';
import { setCredentials } from '../features/auth/authSlice';

export const testUser: UserSelf = {
	id: 3,
	name: 'Anna',
	avatar: null,
	email: 'anna@example.com',
	createdAt: '2026-11-27T14:00:00.000Z',
};

export function renderRoutes(routes: RouteObject[], path = '/', opts: { loggedIn?: boolean } = {}) {
	localStorage.clear();
	const store = makeStore();
	if (opts.loggedIn) store.dispatch(setCredentials({ user: testUser, token: 'tok' }));
	const router = createMemoryRouter(routes, { initialEntries: [path], future: routerFuture });
	const utils = render(
		<Provider store={store}>
			<RouterProvider router={router} future={providerFuture} />
		</Provider>,
	);
	return { ...utils, store, router };
}
