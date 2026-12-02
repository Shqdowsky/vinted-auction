import type { Pool } from 'pg';
import { rethrowUserFkViolation } from '../db/userFk';
import type { BidStore } from './types';

interface RecordedRow {
	id: number;
	created_at: Date;
	title: string;
	name: string;
	avatar: string | null;
}

export function createPgBidStore(pool: Pick<Pool, 'query'>): BidStore {
	return {
		async record({ auctionId, userId, amount, endsAt }) {
			try {
				// One statement is one transaction: the bid row and the auction update commit together or not at all,
				// and it costs one round trip instead of BEGIN + 3 statements + COMMIT on a held connection.
				// The auction update is guarded with GREATEST: Lua accepts bids A then B in order, but their inserts can
				// commit as B then A, and the later commit must not pull the price or the end time back.
				const res = await pool.query<RecordedRow>(
					`WITH new_bid AS (
						INSERT INTO bids (auction_id, user_id, amount) VALUES ($1, $2, $3) RETURNING id, created_at
					), moved AS (
						UPDATE auctions
						SET current_price = GREATEST(current_price, $3), ends_at = GREATEST(ends_at, $4::timestamptz)
						WHERE id = $1
						RETURNING title
					)
					SELECT new_bid.id, new_bid.created_at, moved.title, u.name, u.avatar
					FROM new_bid, moved, users u
					WHERE u.id = $2`,
					[auctionId, userId, amount, endsAt],
				);
				const row = res.rows[0];
				// Cannot happen: the INSERT above already fails on a missing auction or user. Fail loudly if it ever does.
				if (!row) throw new Error(`bid on auction ${auctionId} stored no row`);
				return {
					id: row.id,
					createdAt: row.created_at,
					auctionTitle: row.title,
					bidder: { id: userId, name: row.name, avatar: row.avatar },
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
