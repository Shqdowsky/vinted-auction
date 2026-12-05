import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { routes } from '../app/routes';
import { API_URL } from '../lib/config';
import { noNotifications } from '../test/handlers';
import { renderRoutes, testUser } from '../test/utils';

const server = setupServer(noNotifications);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

async function fill(label: RegExp, value: string) {
	await userEvent.type(screen.getByLabelText(label), value);
}

describe('LoginPage', () => {
	it('shows validation errors and does not call the API for empty fields', async () => {
		renderRoutes(routes, '/login');
		await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
		expect(await screen.findByText('Enter a valid email address.')).toBeInTheDocument();
		expect(screen.getByText('Enter your password.')).toBeInTheDocument();
	});

	it('logs in, stores the session and goes home', async () => {
		server.use(http.post(`${API_URL}/auth/login`, () => HttpResponse.json({ token: 't1', user: testUser })));
		const { store, router } = renderRoutes(routes, '/login');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'password123');
		await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
		await waitFor(() => expect(router.state.location.pathname).toBe('/'));
		expect(store.getState().auth.token).toBe('t1');
	});

	it('shows a message for invalid_credentials', async () => {
		server.use(http.post(`${API_URL}/auth/login`, () => HttpResponse.json({ error: 'invalid_credentials' }, { status: 401 })));
		renderRoutes(routes, '/login');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'wrongpass1');
		await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Wrong email or password.');
	});

	it('links to the register page', () => {
		renderRoutes(routes, '/login');
		expect(screen.getByRole('link', { name: /create an account/i })).toHaveAttribute('href', '/register');
	});

	it('sends a logged-in user home', () => {
		const { router } = renderRoutes(routes, '/login', { loggedIn: true });
		expect(router.state.location.pathname).toBe('/');
	});
});

describe('RegisterPage', () => {
	it('validates name, email and password length', async () => {
		renderRoutes(routes, '/register');
		await fill(/name/i, 'A');
		await fill(/email/i, 'nope');
		await fill(/password/i, 'short');
		await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
		expect(await screen.findByText('Name must be 2-40 characters.')).toBeInTheDocument();
		expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
		expect(screen.getByText('Password must be at least 8 characters.')).toBeInTheDocument();
	});

	it('registers, stores the session and goes home', async () => {
		let body: unknown;
		server.use(
			http.post(`${API_URL}/auth/register`, async ({ request }) => {
				body = await request.json();
				return HttpResponse.json({ token: 't2', user: testUser }, { status: 201 });
			}),
		);
		const { store, router } = renderRoutes(routes, '/register');
		await fill(/name/i, 'Anna');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'password123');
		await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
		await waitFor(() => expect(router.state.location.pathname).toBe('/'));
		expect(body).toEqual({ name: 'Anna', email: 'anna@example.com', password: 'password123' });
		expect(store.getState().auth.token).toBe('t2');
	});

	it('shows a message for email_taken', async () => {
		server.use(http.post(`${API_URL}/auth/register`, () => HttpResponse.json({ error: 'email_taken' }, { status: 409 })));
		renderRoutes(routes, '/register');
		await fill(/name/i, 'Anna');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'password123');
		await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('An account with this email already exists.');
	});

	it('maps server validation_error details onto fields', async () => {
		server.use(
			http.post(`${API_URL}/auth/register`, () =>
				HttpResponse.json({ error: 'validation_error', details: { email: 'invalid email' } }, { status: 400 }),
			),
		);
		renderRoutes(routes, '/register');
		await fill(/name/i, 'Anna');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'password123');
		await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
		expect(await screen.findByText('invalid email')).toBeInTheDocument();
	});

	it('shows a generic message when the server is unreachable', async () => {
		server.use(http.post(`${API_URL}/auth/register`, () => HttpResponse.error()));
		renderRoutes(routes, '/register');
		await fill(/name/i, 'Anna');
		await fill(/email/i, 'anna@example.com');
		await fill(/password/i, 'password123');
		await userEvent.click(screen.getByRole('button', { name: 'Sign up' }));
		expect(await screen.findByRole('alert')).toHaveTextContent('Could not reach the server. Please try again.');
	});
});
