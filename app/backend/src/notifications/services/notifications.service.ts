import { PAGE_SIZE } from '@auction/shared';
import type { MarkNotificationReadResponse, Notification, NotificationListResponse, ReadAllNotificationsResponse } from '@auction/shared';
import { HttpError } from '../../errors';
import type { NotificationEvents, NotificationPusher, NotificationRepo, NotificationRow } from '../types';

/** The one builder of the API shape, shared by REST and `notification:new`. */
function toNotification(row: NotificationRow): Notification {
	return {
		id: row.id,
		type: row.type,
		auctionId: row.auctionId,
		read: row.read,
		createdAt: row.createdAt.toISOString(),
		auction: { id: row.auctionId, title: row.auctionTitle, image: row.image },
	};
}

export interface NotificationsService {
	list(userId: number, page: number): Promise<NotificationListResponse>;
	/** Throws 404 not_found for a missing row and for another user's row. */
	markRead(userId: number, id: number): Promise<MarkNotificationReadResponse>;
	markAllRead(userId: number): Promise<ReadAllNotificationsResponse>;
}

export function createNotificationsService({ repo }: { repo: NotificationRepo }): NotificationsService {
	return {
		async list(userId, page) {
			const { rows, total, unreadCount } = await repo.list(userId, page);
			return { items: rows.map(toNotification), page, pageSize: PAGE_SIZE, total, unreadCount };
		},

		async markRead(userId, id) {
			const row = await repo.markRead(userId, id);
			if (!row) throw new HttpError(404, 'not_found', 'Notification not found');
			return { notification: toNotification(row), unreadCount: await repo.unreadCount(userId) };
		},

		async markAllRead(userId) {
			await repo.markAllRead(userId);
			return { unreadCount: 0 };
		},
	};
}

/** Called only after the transaction that saved `row` has committed, so the count includes it. */
export function createNotificationPusher({
	repo,
	events,
}: {
	repo: Pick<NotificationRepo, 'unreadCount'>;
	events: NotificationEvents;
}): NotificationPusher {
	return {
		async push(row) {
			const unreadCount = await repo.unreadCount(row.userId);
			events.notificationNew(row.userId, { notification: toNotification(row), unreadCount });
		},
	};
}
