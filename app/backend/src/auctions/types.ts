import type { AuctionSort, AuctionStatus, Category } from '@auction/shared';

export interface PublicUserRow {
	id: number;
	name: string;
	avatar: string | null;
}

/** Validated GET /auctions query with defaults applied. */
export interface ListFilters {
	category?: Category;
	status: AuctionStatus;
	q?: string;
	minPrice?: number;
	maxPrice?: number;
	sort: AuctionSort;
	page: number;
}

export interface SummaryRow {
	id: number;
	title: string;
	category: Category;
	status: AuctionStatus;
	image: string | null;
	startPrice: number;
	currentPrice: number;
	bidCount: number;
	endsAt: Date;
	seller: PublicUserRow;
}

export interface DetailRow {
	id: number;
	title: string;
	description: string;
	category: Category;
	status: AuctionStatus;
	startPrice: number;
	minIncrement: number;
	currentPrice: number;
	/** Postgres count of bids; only used when Redis has no live value. */
	bidCount: number;
	endsAt: Date;
	createdAt: Date;
	finalPrice: number | null;
	winnerId: number | null;
	/** user_id of the newest bid (= highest bidder), or null. */
	lastBidderId: number | null;
	winner: PublicUserRow | null;
	seller: PublicUserRow & { createdAt: Date; auctionsSold: number };
	images: Array<{ url: string; position: number }>;
}

export interface BidRow {
	id: number;
	auctionId: number;
	amount: number;
	createdAt: Date;
	user: PublicUserRow;
}

export interface AuctionRepo {
	/** One count query plus one page query. */
	list(filters: ListFilters): Promise<{ rows: SummaryRow[]; total: number }>;
	findDetail(id: number): Promise<DetailRow | null>;
	/** Newest first. Returns null when the auction does not exist. */
	listBids(auctionId: number, page: number): Promise<{ rows: BidRow[]; total: number } | null>;
}

/** Live values of one active auction, parsed from the Redis hash `auction:{id}`. */
export interface LiveAuction {
	currentPrice: number;
	bidCount: number;
	endsAt: Date;
	status: AuctionStatus | undefined;
	/** The seed (and the future Lua script) stores '' when there are no bids; that becomes null here. */
	leaderId: number | null;
}

export interface LiveStore {
	/** One round trip for all ids. Ids without a usable hash are absent from the map. Never throws. */
	getMany(ids: number[]): Promise<Map<number, LiveAuction>>;
}
