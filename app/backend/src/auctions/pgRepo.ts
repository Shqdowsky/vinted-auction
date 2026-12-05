import { PAGE_SIZE } from '@auction/shared';
import type { AuctionStatus, Category } from '@auction/shared';
import type { Pool, QueryResult, QueryResultRow } from 'pg';
import { buildListQueries } from './sql';
import type { AuctionRepo, BidRow, DetailRow, SummaryRow } from './types';

interface SummaryDb {
	id: number;
	title: string;
	category: Category;
	status: AuctionStatus;
	start_price: number;
	current_price: number;
	ends_at: Date;
	seller_id: number;
	seller_name: string;
	seller_avatar: string | null;
	image: string | null;
	bid_count: number;
}

interface DetailDb {
	id: number;
	title: string;
	description: string;
	category: Category;
	status: AuctionStatus;
	start_price: number;
	min_increment: number;
	current_price: number;
	ends_at: Date;
	created_at: Date;
	final_price: number | null;
	winner_id: number | null;
	bid_count: number;
	last_bidder_id: number | null;
	seller_id: number;
	seller_name: string;
	seller_avatar: string | null;
	seller_created_at: Date;
	auctions_sold: number;
	winner_name: string | null;
	winner_avatar: string | null;
}

/** A Pool or a checked-out client: lets findDetail run inside a transaction. */
export interface Queryable {
	query<R extends QueryResultRow>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
}

export function createPgAuctionRepo(pool: Pool): AuctionRepo {
	return {
		async list(filters) {
			const q = buildListQueries(filters);
			// Independent statements: run them concurrently on two pool connections.
			const [count, page] = await Promise.all([
				pool.query<{ total: number }>(q.countSql, q.countParams),
				pool.query<SummaryDb>(q.pageSql, q.pageParams),
			]);
			const rows: SummaryRow[] = page.rows.map((r) => ({
				id: r.id,
				title: r.title,
				category: r.category,
				status: r.status,
				image: r.image,
				startPrice: r.start_price,
				currentPrice: r.current_price,
				bidCount: r.bid_count,
				endsAt: r.ends_at,
				seller: { id: r.seller_id, name: r.seller_name, avatar: r.seller_avatar },
			}));
			return { rows, total: count.rows[0]!.total };
		},

		async findDetail(id) {
			return queryDetail(pool, id);
		},

		async listBids(auctionId, page) {
			// One cheap statement answers both "does it exist" and "how many bids" (bids_auction_idx).
			const head = await pool.query<{ total: number; found: boolean }>(
				`SELECT (SELECT count(*)::int FROM bids WHERE auction_id = $1) AS total,
					EXISTS (SELECT 1 FROM auctions WHERE id = $1) AS found`,
				[auctionId],
			);
			const { total, found } = head.rows[0]!;
			if (!found) return null;
			const offset = (page - 1) * PAGE_SIZE;
			if (total <= offset) return { rows: [], total };
			const res = await pool.query<{
				id: number;
				auction_id: number;
				amount: number;
				created_at: Date;
				user_id: number;
				user_name: string;
				user_avatar: string | null;
			}>(
				`SELECT b.id, b.auction_id, b.amount, b.created_at, u.id AS user_id, u.name AS user_name, u.avatar AS user_avatar
				FROM bids b JOIN users u ON u.id = b.user_id
				WHERE b.auction_id = $1
				ORDER BY b.id DESC
				LIMIT $2 OFFSET $3`,
				[auctionId, PAGE_SIZE, offset],
			);
			const rows: BidRow[] = res.rows.map((r) => ({
				id: r.id,
				auctionId: r.auction_id,
				amount: r.amount,
				createdAt: r.created_at,
				user: { id: r.user_id, name: r.user_name, avatar: r.user_avatar },
			}));
			return { rows, total };
		},
	};
}

/** Reads one auction with its seller, winner and images; null when it does not exist. */
export async function queryDetail(db: Queryable, id: number): Promise<DetailRow | null> {
	const [main, images] = await Promise.all([
		db.query<DetailDb>(
			`SELECT a.id, a.title, a.description, a.category, a.status, a.start_price, a.min_increment,
				a.current_price, a.ends_at, a.created_at, a.final_price, a.winner_id,
				(SELECT count(*)::int FROM bids b WHERE b.auction_id = a.id) AS bid_count,
				(SELECT b.user_id FROM bids b WHERE b.auction_id = a.id ORDER BY b.id DESC LIMIT 1) AS last_bidder_id,
				s.id AS seller_id, s.name AS seller_name, s.avatar AS seller_avatar, s.created_at AS seller_created_at,
				(SELECT count(*)::int FROM auctions x WHERE x.seller_id = a.seller_id AND x.status = 'ended') AS auctions_sold,
				w.name AS winner_name, w.avatar AS winner_avatar
			FROM auctions a
			JOIN users s ON s.id = a.seller_id
			LEFT JOIN users w ON w.id = a.winner_id
			WHERE a.id = $1`,
			[id],
		),
		db.query<{ url: string; position: number }>(
			'SELECT url, position FROM auction_images WHERE auction_id = $1 ORDER BY position',
			[id],
		),
	]);
	const r = main.rows[0];
	if (!r) return null;
	const row: DetailRow = {
		id: r.id,
		title: r.title,
		description: r.description,
		category: r.category,
		status: r.status,
		startPrice: r.start_price,
		minIncrement: r.min_increment,
		currentPrice: r.current_price,
		bidCount: r.bid_count,
		endsAt: r.ends_at,
		createdAt: r.created_at,
		finalPrice: r.final_price,
		winnerId: r.winner_id,
		lastBidderId: r.last_bidder_id,
		winner:
			r.winner_id === null ? null : { id: r.winner_id, name: r.winner_name!, avatar: r.winner_avatar },
		seller: {
			id: r.seller_id,
			name: r.seller_name,
			avatar: r.seller_avatar,
			createdAt: r.seller_created_at,
			auctionsSold: r.auctions_sold,
		},
		images: images.rows.map((i) => ({ url: i.url, position: i.position })),
	};
	return row;
}
