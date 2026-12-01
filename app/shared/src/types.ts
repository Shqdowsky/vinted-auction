// Mirrors api.md v0.1.3. Money is an integer in cents. Timestamps are ISO 8601 UTC strings.
import type { CATEGORIES, AUCTION_STATUSES, AUCTION_SORTS } from './constants';
import type { ErrorCode } from './errors';

export type Category = (typeof CATEGORIES)[number];
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];
export type AuctionSort = (typeof AUCTION_SORTS)[number];

/** Public user. `avatar` is a url or null. */
export interface User {
	id: number;
	name: string;
	avatar: string | null;
}

export interface UserSelf extends User {
	email: string;
	createdAt: string;
}

/** `{ error, message?, details? }` */
export interface ErrorBody {
	error: ErrorCode;
	message?: string;
	details?: unknown;
}

export interface RegisterRequest {
	name: string;
	email: string;
	password: string;
}

export interface LoginRequest {
	email: string;
	password: string;
}

/** 201 from POST /auth/register, 200 from POST /auth/login. */
export interface AuthResponse {
	token: string;
	user: UserSelf;
}

/** 200 from GET /auth/me. */
export interface MeResponse {
	user: UserSelf;
}

/** Paged responses: `{ items, page, pageSize, total }`. */
export interface Paged<T> {
	items: T[];
	page: number;
	pageSize: number;
	total: number;
}

/** Row of GET /auctions. `image` is the first image url or null. */
export interface AuctionSummary {
	id: number;
	title: string;
	category: Category;
	status: AuctionStatus;
	image: string | null;
	startPrice: number;
	currentPrice: number;
	bidCount: number;
	endsAt: string;
	seller: User;
}

export interface AuctionImage {
	url: string;
	position: number;
}

export interface AuctionDetail {
	id: number;
	title: string;
	description: string;
	category: Category;
	status: AuctionStatus;
	images: AuctionImage[];
	startPrice: number;
	minIncrement: number;
	currentPrice: number;
	bidCount: number;
	endsAt: string;
	createdAt: string;
	/** User id of the highest bidder, or null. */
	leaderId: number | null;
	/** Only when status = ended. */
	winner: User | null;
	finalPrice: number | null;
	seller: User & { memberSince: string; auctionsSold: number };
	/** ISO, for the countdown offset. */
	serverTime: string;
}

/** 200 from GET /auctions/:id. */
export interface AuctionDetailResponse {
	auction: AuctionDetail;
}

export interface Bid {
	id: number;
	auctionId: number;
	amount: number;
	createdAt: string;
	user: User;
}

/** Query of GET /auctions (after validation; prices in cents). */
export interface AuctionListQuery {
	category?: Category;
	status?: AuctionStatus;
	q?: string;
	minPrice?: number;
	maxPrice?: number;
	sort?: AuctionSort;
	page?: number;
}

/**
 * Text fields of POST /auctions (multipart/form-data). On the wire every value is a string:
 * `startPrice` and `minIncrement` are integer cents written as digits. Files go in `images[]`.
 */
export interface CreateAuctionFields {
	title: string;
	description: string;
	category: Category;
	startPrice: number;
	minIncrement: number;
	/** ISO 8601 UTC. */
	endsAt: string;
}

/** 201 from POST /auctions. */
export interface CreateAuctionResponse {
	auction: AuctionDetail;
}
