import { PAGE_SIZE } from '@auction/shared';
import type { NotificationType } from '@auction/shared';
import type { Pool } from 'pg';
import type { NotificationRepo, NotificationRow } from './types';

interface NotificationDb {
	id: number;
	user_id: number;
	type: NotificationType;
	auction_id: number;
	read: boolean;
	created_at: Date;
	title: string;
	image: string | null;
}

/** Selects the API columns from `source`, a table or CTE that has the columns of `notifications`. */
const selectFrom = (source: string): string => `SELECT n.id, n.user_id, n.type, n.auction_id, n.read, n.created_at, a.title,
	(SELECT i.url FROM auction_images i WHERE i.auction_id = a.id ORDER BY i.position LIMIT 1) AS image
	FROM ${source} n JOIN auctions a ON a.id = n.auction_id`;

const toRow = (r: NotificationDb): NotificationRow => ({
	id: r.id,
	userId: r.user_id,
	type: r.type,
	auctionId: r.auction_id,
	read: r.read,
	createdAt: r.created_at,
	auctionTitle: r.title,
	image: r.image,
});

export function createPgNotificationRepo(pool: Pick<Pool, 'query'>): NotificationRepo {
	return {
		async list(userId, page) {
			const [counts, rows] = await Promise.all([
				pool.query<{ total: number; unread: number }>(
					'SELECT count(*)::int AS total, count(*) FILTER (WHERE NOT read)::int AS unread FROM notifications WHERE user_id = $1',
					[userId],
				),
				// `id` breaks ties between equal timestamps, so pages never repeat or skip a row.
				pool.query<NotificationDb>(
					`${selectFrom('notifications')} WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT $2 OFFSET $3`,
					[userId, PAGE_SIZE, (page - 1) * PAGE_SIZE],
				),
			]);
			return { rows: rows.rows.map(toRow), total: counts.rows[0]!.total, unreadCount: counts.rows[0]!.unread };
		},

		async markRead(userId, id) {
			// The owner check is part of the UPDATE, so another user's id is indistinguishable from a missing one.
			const res = await pool.query<NotificationDb>(
				`WITH marked AS (UPDATE notifications SET read = true WHERE id = $1 AND user_id = $2 RETURNING *)
				${selectFrom('marked')}`,
				[id, userId],
			);
			return res.rows[0] ? toRow(res.rows[0]) : null;
		},

		async markAllRead(userId) {
			await pool.query('UPDATE notifications SET read = true WHERE user_id = $1 AND NOT read', [userId]);
		},

		async unreadCount(userId) {
			const res = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND NOT read', [userId]);
			return res.rows[0]!.n;
		},
	};
}
