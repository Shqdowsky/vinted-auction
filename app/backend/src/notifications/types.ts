import type { NotificationNewPayload, NotificationType } from '@auction/shared';

/** One notification joined with the little the API shows about its auction. */
export interface NotificationRow {
	id: number;
	userId: number;
	type: NotificationType;
	auctionId: number;
	read: boolean;
	createdAt: Date;
	auctionTitle: string;
	/** First image url, or null. */
	image: string | null;
}

export interface NotificationRepo {
	/** Only this user's rows, newest first, pageSize 20. `total` and `unreadCount` cover all pages. */
	list(userId: number, page: number): Promise<{ rows: NotificationRow[]; total: number; unreadCount: number }>;
	/** Null when the row does not exist or belongs to someone else. Marking a read row again is fine. */
	markRead(userId: number, id: number): Promise<NotificationRow | null>;
	markAllRead(userId: number): Promise<void>;
	unreadCount(userId: number): Promise<number>;
}

/** Socket side effect. Implementations may throw; the caller logs it. */
export interface NotificationEvents {
	notificationNew(userId: number, payload: NotificationNewPayload): void;
}

/** Sends `notification:new` for a row that is already committed. Throws when it cannot; the caller logs it. */
export interface NotificationPusher {
	push(row: NotificationRow): Promise<void>;
}
