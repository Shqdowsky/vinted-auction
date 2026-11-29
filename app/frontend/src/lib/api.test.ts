import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { UserSelf } from '@auction/shared';
import { api } from './api';
import { makeStore } from '../app/store';
import { setCredentials } from '../features/auth/authSlice';
import { API_URL } from './config';

const user: UserSelf = { id: 1, name: 'Anna', avatar: null, email: 'a@example.com', createdAt: '2026-11-27T14:00:00.000Z' };
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => localStorage.clear());

describe('auth endpoints', () => {
	it('login stores credentials in the auth slice', async () => {
		server.use(http.post(`${API_URL}/auth/login`, () => HttpResponse.json({ token: 't1', user })));
		const store = makeStore();
		await store.dispatch(api.endpoints.login.initiate({ email: 'a@example.com', password: 'password123' }));
		expect(store.getState().auth).toEqual({ user, token: 't1' });
	});

	it('register stores credentials in the auth slice', async () => {
		server.use(http.post(`${API_URL}/auth/register`, () => HttpResponse.json({ token: 't2', user }, { status: 201 })));
		const store = makeStore();
		await store.dispatch(api.endpoints.register.initiate({ name: 'Anna', email: 'a@example.com', password: 'password123' }));
		expect(store.getState().auth.token).toBe('t2');
	});

	it('returns the error body on email_taken', async () => {
		server.use(http.post(`${API_URL}/auth/register`, () => HttpResponse.json({ error: 'email_taken' }, { status: 409 })));
		const store = makeStore();
		const res = await store.dispatch(api.endpoints.register.initiate({ name: 'Anna', email: 'a@example.com', password: 'password123' }));
		expect(res.error).toMatchObject({ status: 409, data: { error: 'email_taken' } });
		expect(store.getState().auth.token).toBeNull();
	});

	it('sends the Bearer header when a token exists', async () => {
		let header: string | null = null;
		server.use(
			http.get(`${API_URL}/auth/me`, ({ request }) => {
				header = request.headers.get('authorization');
				return HttpResponse.json({ user });
			}),
		);
		const store = makeStore();
		store.dispatch(setCredentials({ user, token: 'abc' }));
		await store.dispatch(api.endpoints.me.initiate());
		expect(header).toBe('Bearer abc');
	});

	it('clears the session on a 401 when a token was sent', async () => {
		server.use(http.get(`${API_URL}/auth/me`, () => HttpResponse.json({ error: 'unauthorized' }, { status: 401 })));
		const store = makeStore();
		store.dispatch(setCredentials({ user, token: 'expired' }));
		await store.dispatch(api.endpoints.me.initiate());
		expect(store.getState().auth).toEqual({ user: null, token: null });
		expect(localStorage.getItem('auction.auth')).toBeNull();
	});

	it('keeps no session after a failed login (invalid_credentials)', async () => {
		server.use(http.post(`${API_URL}/auth/login`, () => HttpResponse.json({ error: 'invalid_credentials' }, { status: 401 })));
		const store = makeStore();
		const res = await store.dispatch(api.endpoints.login.initiate({ email: 'a@example.com', password: 'wrong-pass' }));
		expect(res.error).toMatchObject({ data: { error: 'invalid_credentials' } });
		expect(store.getState().auth.token).toBeNull();
	});

	it('persists credentials to localStorage', async () => {
		server.use(http.post(`${API_URL}/auth/login`, () => HttpResponse.json({ token: 't1', user })));
		const store = makeStore();
		await store.dispatch(api.endpoints.login.initiate({ email: 'a@example.com', password: 'password123' }));
		expect(JSON.parse(localStorage.getItem('auction.auth')!)).toEqual({ user, token: 't1' });
	});
});
