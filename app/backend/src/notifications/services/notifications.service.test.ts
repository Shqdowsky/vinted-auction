import { describe, expect, it } from 'vitest';
import { HttpError } from '../../errors';
import { FakeNotificationEvents, FakeNotificationRepo, noteRow } from '../tests/fakes';
import { createNotificationPusher, createNotificationsService } from './notifications.service';

const shaped = {
	id: 1,
	type: 'outbid',
	auctionId: 9,
	read: false,
	createdAt: '2026-12-01T09:00:00.000Z',
	auction: { id: 9, title: 'Red jacket', image: '/uploads/a.png' },
};

function setup() {
	const repo = new FakeNotificationRepo();
	return { repo, service: createNotificationsService({ repo }) };
}

describe('notifications service', () => {
	it('lists the caller rows in the api.md shape with paging and unreadCount', async () => {
		const { repo, service } = setup();
		repo.rows = [noteRow(), noteRow({ id: 2, userId: 6 })];
		expect(await service.list(5, 1)).toEqual({ items: [shaped], page: 1, pageSize: 20, total: 1, unreadCount: 1 });
	});

	it('marks one read and returns it with the new unreadCount', async () => {
		const { repo, service } = setup();
		repo.rows = [noteRow(), noteRow({ id: 2 })];
		expect(await service.markRead(5, 1)).toEqual({ notification: { ...shaped, read: true }, unreadCount: 1 });
	});

	it("404 not_found for another user's row, which stays unread", async () => {
		const { repo, service } = setup();
		repo.rows = [noteRow({ userId: 6 })];
		const err = (await service.markRead(5, 1).catch((e: unknown) => e)) as HttpError;
		expect(err).toBeInstanceOf(HttpError);
		expect([err.status, err.code]).toEqual([404, 'not_found']);
		expect(repo.rows[0]!.read).toBe(false);
	});

	it('read-all answers unreadCount 0 and only touches the caller', async () => {
		const { repo, service } = setup();
		repo.rows = [noteRow(), noteRow({ id: 2, userId: 6 })];
		expect(await service.markAllRead(5)).toEqual({ unreadCount: 0 });
		expect(repo.rows.map((r) => r.read)).toEqual([true, false]);
	});
});

describe('notification pusher', () => {
	it("emits notification:new to the recipient with that user's unreadCount", async () => {
		const repo = new FakeNotificationRepo();
		const events = new FakeNotificationEvents();
		repo.rows = [noteRow(), noteRow({ id: 2 })];
		await createNotificationPusher({ repo, events }).push(repo.rows[0]!);
		expect(events.sent).toEqual([{ userId: 5, payload: { notification: shaped, unreadCount: 2 } }]);
	});
});
