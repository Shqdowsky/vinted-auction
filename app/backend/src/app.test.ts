import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';
import { UserNotFoundError } from './errors';

const app = createApp({
	corsOrigin: 'http://localhost:5173',
	uploadsDir: '.',
	health: async () => ({ postgres: true, redis: true }),
});

describe('UserNotFoundError', () => {
	it('is answered as 401 unauthorized by the central error handler, from any route', async () => {
		const failing = express.Router();
		failing.get('/', () => {
			throw new UserNotFoundError();
		});
		const res = await request(
			createApp({
				corsOrigin: 'http://localhost:5173',
				uploadsDir: '.',
				health: async () => ({ postgres: true, redis: true }),
				routes: [['/boom', failing]],
			}),
		).get('/boom');
		expect(res.status).toBe(401);
		expect(res.body).toEqual({ error: 'unauthorized', message: 'User no longer exists' });
	});
});

describe('CORS', () => {
	it('exposes the Date header to the allowed origin so the browser can read the server clock', async () => {
		const res = await request(app).get('/health').set('Origin', 'http://localhost:5173');
		expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
		expect(res.headers['access-control-expose-headers']).toBe('Date');
	});

	it('sends no CORS headers to a foreign origin', async () => {
		const res = await request(app).get('/health').set('Origin', 'http://evil.example');
		expect(res.headers['access-control-allow-origin']).toBeUndefined();
		expect(res.headers['access-control-expose-headers']).toBeUndefined();
	});
});
