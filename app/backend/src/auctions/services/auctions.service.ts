import { PAGE_SIZE } from '@auction/shared';
import type { AuctionDetail, AuctionSummary, Bid, Paged } from '@auction/shared';
import { HttpError } from '../../errors';
import type { AuctionRepo, DetailRow, ListFilters, LiveAuction, LiveStore, SummaryRow } from '../types';

function toSummary(row: SummaryRow, live: LiveAuction | undefined): AuctionSummary {
	// Live values only matter while running; finished auctions are final in Postgres.
	const useLive = row.status === 'active' && live !== undefined;
	return {
		id: row.id,
		title: row.title,
		category: row.category,
		status: row.status,
		image: row.image,
		startPrice: row.startPrice,
		currentPrice: useLive ? live.currentPrice : row.currentPrice,
		bidCount: useLive ? live.bidCount : row.bidCount,
		endsAt: (useLive ? live.endsAt : row.endsAt).toISOString(),
		seller: { id: row.seller.id, name: row.seller.name, avatar: row.seller.avatar },
	};
}

/** Also used for the 201 body of POST /auctions, so there is one detail builder. */
export function toDetail(row: DetailRow, live: LiveAuction | undefined, serverTime: Date): AuctionDetail {
	let currentPrice = row.currentPrice;
	let bidCount = row.bidCount;
	let endsAt = row.endsAt;
	let status = row.status;
	let leaderId: number | null;

	if (row.status === 'active') {
		if (live) {
			currentPrice = live.currentPrice;
			bidCount = live.bidCount;
			endsAt = live.endsAt;
			status = live.status ?? row.status;
			leaderId = live.leaderId;
		} else {
			console.warn(`auction ${row.id} is active but its Redis hash is missing; serving Postgres values`);
			leaderId = row.lastBidderId;
		}
	} else {
		// ended: the winner is the leader and final_price is the price; unsold: nobody leads.
		if (row.status === 'ended' && row.finalPrice !== null) currentPrice = row.finalPrice;
		leaderId = row.status === 'ended' ? row.winnerId : null;
	}

	const ended = row.status === 'ended';
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		category: row.category,
		status,
		images: row.images.map((i) => ({ url: i.url, position: i.position })),
		startPrice: row.startPrice,
		minIncrement: row.minIncrement,
		currentPrice,
		bidCount,
		endsAt: endsAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
		leaderId,
		winner: ended && row.winner ? { id: row.winner.id, name: row.winner.name, avatar: row.winner.avatar } : null,
		finalPrice: ended ? row.finalPrice : null,
		seller: {
			id: row.seller.id,
			name: row.seller.name,
			avatar: row.seller.avatar,
			memberSince: row.seller.createdAt.toISOString(),
			auctionsSold: row.seller.auctionsSold,
		},
		serverTime: serverTime.toISOString(),
	};
}

export interface AuctionsServiceDeps {
	repo: AuctionRepo;
	live: LiveStore;
	/** Injected so tests can pin serverTime. */
	now?: () => Date;
}

export interface AuctionsService {
	list(filters: Omit<ListFilters, 'q'> & { q?: string | undefined }): Promise<Paged<AuctionSummary>>;
	/** Throws 404 not_found when the auction does not exist. */
	detail(id: number): Promise<AuctionDetail>;
	/** Newest first. Throws 404 not_found when the auction does not exist. */
	bids(id: number, page: number): Promise<Paged<Bid>>;
}

export function createAuctionsService({ repo, live, now = () => new Date() }: AuctionsServiceDeps): AuctionsService {
	return {
		async list(filters) {
			const { q, ...rest } = filters;
			const { rows, total } = await repo.list(q ? { ...rest, q } : rest);
			const activeIds = rows.filter((r) => r.status === 'active').map((r) => r.id);
			const liveById = activeIds.length > 0 ? await live.getMany(activeIds) : new Map<number, LiveAuction>();
			return {
				items: rows.map((r) => toSummary(r, liveById.get(r.id))),
				page: filters.page,
				pageSize: PAGE_SIZE,
				total,
			};
		},

		async detail(id) {
			const row = await repo.findDetail(id);
			if (!row) throw new HttpError(404, 'not_found', 'Auction not found');
			const liveAuction = row.status === 'active' ? (await live.getMany([id])).get(id) : undefined;
			return toDetail(row, liveAuction, now());
		},

		async bids(id, page) {
			const result = await repo.listBids(id, page);
			if (!result) throw new HttpError(404, 'not_found', 'Auction not found');
			return {
				items: result.rows.map((b) => ({
					id: b.id,
					auctionId: b.auctionId,
					amount: b.amount,
					createdAt: b.createdAt.toISOString(),
					user: { id: b.user.id, name: b.user.name, avatar: b.user.avatar },
				})),
				page,
				pageSize: PAGE_SIZE,
				total: result.total,
			};
		},
	};
}
