import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app';

const app = createApp({
	corsOrigin: 'http://localhost:5173',
	uploadsDir: '.',
	health: async () => ({ postgres: true, redis: true }),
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
