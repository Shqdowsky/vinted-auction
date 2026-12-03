// In-memory test doubles for the notification ports.
import type { NotificationNewPayload } from '@auction/shared';
import type { NotificationEvents, NotificationPusher, NotificationRepo, NotificationRow } from '../types';

export function noteRow(over: Partial<NotificationRow> = {}): NotificationRow {
	return {
		id: 1,
		userId: 5,
		type: 'outbid',
		auctionId: 9,
		read: false,
		createdAt: new Date('2026-12-01T09:00:00.000Z'),
		auctionTitle: 'Red jacket',
		image: '/uploads/a.png',
		...over,
	};
}

export class FakeNotificationRepo implements NotificationRepo {
	rows: NotificationRow[] = [];
	listCalls: Array<{ userId: number; page: number }> = [];

	async list(userId: number, page: number) {
		this.listCalls.push({ userId, page });
		const mine = this.rows.filter((r) => r.userId === userId).sort((a, b) => b.id - a.id);
		return { rows: mine.slice((page - 1) * 20, page * 20), total: mine.length, unreadCount: mine.filter((r) => !r.read).length };
	}

	async markRead(userId: number, id: number) {
		const row = this.rows.find((r) => r.id === id && r.userId === userId);
		if (!row) return null;
		row.read = true;
		return { ...row };
	}

	async markAllRead(userId: number) {
		for (const r of this.rows) if (r.userId === userId) r.read = true;
	}

	async unreadCount(userId: number) {
		return this.rows.filter((r) => r.userId === userId && !r.read).length;
	}
}

export class FakeNotificationEvents implements NotificationEvents {
	sent: Array<{ userId: number; payload: NotificationNewPayload }> = [];
	failWith: Error | undefined;

	notificationNew(userId: number, payload: NotificationNewPayload): void {
		if (this.failWith) throw this.failWith;
		this.sent.push({ userId, payload });
	}
}

export class FakeNotificationPusher implements NotificationPusher {
	pushed: NotificationRow[] = [];
	/** When set, push of a row for this user id rejects. */
	failFor: number | undefined;

	constructor(private readonly log: string[] = []) {}

	async push(row: NotificationRow): Promise<void> {
		this.log.push(`push:${row.type}`);
		if (this.failFor === row.userId) throw new Error('push failed');
		this.pushed.push(row);
	}
}
