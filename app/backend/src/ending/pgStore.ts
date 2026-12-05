import type { Pool, PoolClient } from 'pg';
import type { NotificationType, User } from '@auction/shared';
import type { NotificationRow } from '../notifications/types';
import type { ClosedAuction, EndingStore } from './types';

const INT32_MAX = 2_147_483_647;

interface LockedAuction {
	seller_id: number;
	title: string;
	status: string;
	image: string | null;
}

/** Inserts one notification per (user, type) pair, in the given order, and returns the full rows. */
async function insertNotifications(
	client: PoolClient,
	auctionId: number,
	auction: LockedAuction,
	to: Array<{ userId: number; type: NotificationType }>,
): Promise<NotificationRow[]> {
	const rows: NotificationRow[] = [];
	// At most two rows, inside the closing transaction: a loop is clearer than a multi-row statement.
	for (const { userId, type } of to) {
		const res = await client.query<{ id: number; created_at: Date }>(
			'INSERT INTO notifications (user_id, type, auction_id) VALUES ($1, $2, $3) RETURNING id, created_at',
			[userId, type, auctionId],
		);
		const { id, created_at } = res.rows[0]!;
		rows.push({ id, userId, type, auctionId, read: false, createdAt: created_at, auctionTitle: auction.title, image: auction.image });
	}
	return rows;
}

async function closeLocked(client: PoolClient, auctionId: number): Promise<ClosedAuction | null> {
	// The row lock serializes this with every other close and with the bid insert, which updates the same row.
	const locked = await client.query<LockedAuction>(
		`SELECT a.seller_id, a.title, a.status,
			(SELECT i.url FROM auction_images i WHERE i.auction_id = a.id ORDER BY i.position LIMIT 1) AS image
		FROM auctions a WHERE a.id = $1 FOR UPDATE`,
		[auctionId],
	);
	const auction = locked.rows[0];
	if (!auction || auction.status !== 'active') return null;

	// A separate statement on purpose: under READ COMMITTED it takes a fresh snapshot, so it sees a bid whose
	// transaction we just waited for. The winner is the highest bid in Postgres (CEO decision 1), never the Redis leader.
	const best = await client.query<{ user_id: number; amount: number; name: string; avatar: string | null }>(
		`SELECT b.user_id, b.amount, u.name, u.avatar FROM bids b JOIN users u ON u.id = b.user_id
		WHERE b.auction_id = $1 ORDER BY b.amount DESC, b.id ASC LIMIT 1`,
		[auctionId],
	);
	const top = best.rows[0];

	if (!top) {
		await client.query(`UPDATE auctions SET status = 'unsold', ended_at = now() WHERE id = $1`, [auctionId]);
		return {
			result: { auctionId, winner: null, finalPrice: null, status: 'unsold' },
			notifications: await insertNotifications(client, auctionId, auction, [{ userId: auction.seller_id, type: 'unsold' }]),
		};
	}

	await client.query(
		`UPDATE auctions SET status = 'ended', winner_id = $2, final_price = $3, current_price = $3, ended_at = now() WHERE id = $1`,
		[auctionId, top.user_id, top.amount],
	);
	const winner: User = { id: top.user_id, name: top.name, avatar: top.avatar };
	return {
		result: { auctionId, winner, finalPrice: top.amount, status: 'ended' },
		notifications: await insertNotifications(client, auctionId, auction, [
			{ userId: winner.id, type: 'won' },
			{ userId: auction.seller_id, type: 'sold' },
		]),
	};
}

export function createPgEndingStore(pool: Pool): EndingStore {
	return {
		async close(auctionId) {
			const client = await pool.connect();
			let broken = false;
			try {
				await client.query('BEGIN');
				const closed = await closeLocked(client, auctionId);
				await client.query('COMMIT'); // with nothing to close this only releases the lock
				return closed;
			} catch (err) {
				await client.query('ROLLBACK').catch(() => {
					broken = true; // the pool must discard a connection whose state we can no longer trust
				});
				throw err;
			} finally {
				client.release(broken);
			}
		},

		async findActiveEndsAt(auctionId) {
			const res = await pool.query<{ ends_at: Date }>(`SELECT ends_at FROM auctions WHERE id = $1 AND status = 'active'`, [auctionId]);
			return res.rows[0]?.ends_at ?? null;
		},

		async listActive() {
			const res = await pool.query<{
				id: number;
				seller_id: number;
				start_price: number;
				min_increment: number;
				current_price: number;
				ends_at: Date;
				leader_id: number | null;
				bid_count: number;
			}>(
				`SELECT a.id, a.seller_id, a.start_price, a.min_increment, a.current_price, a.ends_at,
					(SELECT b.user_id FROM bids b WHERE b.auction_id = a.id ORDER BY b.amount DESC, b.id ASC LIMIT 1) AS leader_id,
					(SELECT count(*)::int FROM bids b WHERE b.auction_id = a.id) AS bid_count
				FROM auctions a WHERE a.status = 'active' ORDER BY a.id`,
			);
			return res.rows.map((r) => ({
				id: r.id,
				sellerId: r.seller_id,
				startPrice: r.start_price,
				minIncrement: r.min_increment,
				currentPrice: r.current_price,
				leaderId: r.leader_id,
				bidCount: r.bid_count,
				endsAt: r.ends_at,
			}));
		},

		async findClosedIds(auctionIds) {
			// Ids come from Redis key names: anything beyond int32 cannot be a row and would make the query fail.
			const ids = auctionIds.filter((id) => id <= INT32_MAX);
			if (ids.length === 0) return [];
			const res = await pool.query<{ id: number }>(`SELECT id FROM auctions WHERE id = ANY($1::int[]) AND status <> 'active' ORDER BY id`, [ids]);
			return res.rows.map((r) => r.id);
		},
	};
}
