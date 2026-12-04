import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { createNotificationsRouter } from '../routes/notifications.routes';
import { FakeNotificationRepo, noteRow } from './fakes';

const SECRET = 'notifications-secret';
const auth = { Authorization: `Bearer ${signToken(5, SECRET)}` };

function setup() {
	const repo = new FakeNotificationRepo();
	repo.rows = [noteRow(), noteRow({ id: 2, userId: 6 })];
	const app = createApp({
		corsOrigin: 'http://localhost:5173',
		uploadsDir: '.',
		health: async () => ({ postgres: true, redis: true }),
		routes: [['/notifications', createNotificationsRouter({ repo, jwtSecret: SECRET })]],
	});
	return { repo, api: request(app) };
}

describe('notification routes', () => {
	it.each([
		['get', '/notifications'],
		['post', '/notifications/1/read'],
		['post', '/notifications/read-all'],
	] as const)('%s %s needs auth', async (method, url) => {
		const { api, repo } = setup();
		const res = await api[method](url);
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(repo.rows.every((r) => !r.read)).toBe(true);
	});

	it("GET /notifications returns only the caller's page, default page 1", async () => {
		const { api, repo } = setup();
		const res = await api.get('/notifications').set(auth);
		expect(res.status).toBe(200);
		expect(res.body).toMatchObject({ page: 1, pageSize: 20, total: 1, unreadCount: 1 });
		expect(res.body.items.map((n: { id: number }) => n.id)).toEqual([1]);
		expect(repo.listCalls).toEqual([{ userId: 5, page: 1 }]);
	});

	it('passes ?page= through', async () => {
		const { api, repo } = setup();
		expect((await api.get('/notifications?page=3').set(auth)).body.page).toBe(3);
		expect(repo.listCalls).toEqual([{ userId: 5, page: 3 }]);
	});

	it.each(['0', '-1', '1.5', 'x', '1e3'])('rejects page=%s with 400', async (page) => {
		const res = await setup().api.get(`/notifications?page=${page}`).set(auth);
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
		expect(res.body.details.page).toBeDefined();
	});

	it('POST /:id/read returns the notification and unreadCount, twice in a row', async () => {
		const { api } = setup();
		for (let i = 0; i < 2; i++) {
			const res = await api.post('/notifications/1/read').set(auth);
			expect(res.status).toBe(200);
			expect(res.body.notification).toMatchObject({ id: 1, read: true });
			expect(res.body.unreadCount).toBe(0);
		}
	});

	it.each(['2', '999', 'abc', '1.5', '-1', '0', '99999999999'])('POST /%s/read is 404 not_found', async (id) => {
		const { api, repo } = setup();
		const res = await api.post(`/notifications/${id}/read`).set(auth);
		expect(res.status).toBe(404);
		expect(res.body.error).toBe('not_found');
		expect(repo.rows.every((r) => !r.read)).toBe(true);
	});

	it('POST /read-all answers { unreadCount: 0 }', async () => {
		const { api, repo } = setup();
		const res = await api.post('/notifications/read-all').set(auth);
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ unreadCount: 0 });
		expect(repo.rows.map((r) => r.read)).toEqual([true, false]);
	});
});
