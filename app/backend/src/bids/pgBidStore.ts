import type { Pool } from 'pg';
import { rethrowUserFkViolation } from '../db/userFk';
import type { BidStore } from './types';

interface RecordedRow {
	id: number;
	created_at: Date;
	title: string;
	name: string;
	avatar: string | null;
	note_id: number | null;
	note_created_at: Date | null;
	image: string | null;
}

export function createPgBidStore(pool: Pick<Pool, 'query'>): BidStore {
	return {
		async record({ auctionId, userId, amount, endsAt, outbidUserId }) {
			try {
				// One statement is one transaction: the auction update, the bid row and the notification commit together
				// or not at all, and it costs one round trip instead of BEGIN + 4 statements + COMMIT on a held connection.
				//
				// The UPDATE comes first and feeds both inserts, which is what keeps bids off closed auctions: it takes
				// the row lock, so while the end worker holds that row (SELECT ... FOR UPDATE) this statement waits and
				// then re-checks `status` on the committed row. A closed auction yields no row, so nothing is inserted.
				// In the other order the worker waits for us and sees this bid when it picks the winner.
				//
				// The update is guarded with GREATEST: Lua accepts bids A then B in order, but their inserts can
				// commit as B then A, and the later commit must not pull the price or the end time back.
				//
				// The notification selects from `users` so that a previous leader who has since been deleted inserts
				// nothing: a foreign-key error there would otherwise look like the *bidder* being gone (401).
				const res = await pool.query<RecordedRow>(
					`WITH moved AS (
						UPDATE auctions
						SET current_price = GREATEST(current_price, $3::int), ends_at = GREATEST(ends_at, $4::timestamptz)
						WHERE id = $1 AND status = 'active'
						RETURNING id, title
					), new_bid AS (
						INSERT INTO bids (auction_id, user_id, amount) SELECT id, $2::int, $3::int FROM moved
						RETURNING id, created_at
					), note AS (
						INSERT INTO notifications (user_id, type, auction_id)
						SELECT u.id, 'outbid', moved.id FROM moved, users u WHERE u.id = $5::int AND u.id <> $2::int
						RETURNING id, created_at
					)
					SELECT new_bid.id, new_bid.created_at, moved.title, u.name, u.avatar,
						note.id AS note_id, note.created_at AS note_created_at,
						(SELECT i.url FROM auction_images i WHERE i.auction_id = $1 ORDER BY i.position LIMIT 1) AS image
					FROM new_bid
					CROSS JOIN moved
					JOIN users u ON u.id = $2::int
					LEFT JOIN note ON true`,
					[auctionId, userId, amount, endsAt, outbidUserId],
				);
				const row = res.rows[0];
				// A deleted bidder already failed on the foreign key above, so no row means the auction is closed (or gone).
				if (!row) throw new Error(`bid on auction ${auctionId} refused: the auction is not active`);
				return {
					id: row.id,
					createdAt: row.created_at,
					auctionTitle: row.title,
					bidder: { id: userId, name: row.name, avatar: row.avatar },
					outbid:
						row.note_id === null
							? null
							: {
									id: row.note_id,
									userId: outbidUserId!,
									type: 'outbid',
									auctionId,
									read: false,
									createdAt: row.note_created_at!,
									auctionTitle: row.title,
									image: row.image,
								},
				};
			} catch (err) {
				// Signed token, deleted user: bids_user_id_fkey rejects the row (see db/userFk.ts).
				return rethrowUserFkViolation(err);
			}
		},

		async auctionExists(auctionId) {
			const res = await pool.query('SELECT 1 FROM auctions WHERE id = $1', [auctionId]);
			return (res.rowCount ?? 0) > 0;
		},
	};
}
