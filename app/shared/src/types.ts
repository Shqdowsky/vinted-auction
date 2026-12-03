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

/** Body of POST /auctions/:id/bids. `amount` is integer cents, 1..MAX_BID_AMOUNT. */
export interface PlaceBidRequest {
	amount: number;
}

/** 201 from POST /auctions/:id/bids. `endsAt` is already extended when `extended` is true. */
export interface PlaceBidResponse {
	bid: Bid;
	auction: { currentPrice: number; bidCount: number; endsAt: string; leaderId: number };
	extended: boolean;
}

/** `details` of 400 bid_too_low. */
export interface BidTooLowDetails {
	minAmount: number;
}

/** `details` of 429 rate_limited. */
export interface RateLimitedDetails {
	retryAfterSeconds: number;
}

export type NotificationType = 'outbid' | 'won' | 'sold' | 'unsold';

export interface Notification {
	id: number;
	type: NotificationType;
	auctionId: number;
	read: boolean;
	createdAt: string;
	auction: { id: number; title: string; image: string | null };
}

/** 200 from GET /notifications. `items` are newest first; `unreadCount` covers all pages. */
export interface NotificationListResponse extends Paged<Notification> {
	unreadCount: number;
}

/** 200 from POST /notifications/:id/read. */
export interface MarkNotificationReadResponse {
	notification: Notification;
	unreadCount: number;
}

/** 200 from POST /notifications/read-all. */
export interface ReadAllNotificationsResponse {
	unreadCount: 0;
}

// Socket.IO payloads (api.md section 7). Names are in SOCKET_EVENTS.

/** Client -> server, for auction:join and auction:leave. */
export interface AuctionRoomRequest {
	auctionId: number;
}

/** Ack of auction:join. `error` is `not_found`, `too_many_rooms` or `validation_error`. */
export type JoinAck = { ok: true; serverTime: string } | { ok: false; error: ErrorCode };

/** Ack of auction:leave. A malformed payload gets `{ ok: false, error: 'validation_error' }`. */
export type LeaveAck = { ok: true } | { ok: false; error: ErrorCode };

/** `time:sync`, ISO. */
export interface TimeSyncPayload {
	serverTime: string;
}

/** `bid:new`, to room `auction:{id}`. `endsAt` is authoritative (anti-sniping already applied). */
export interface BidNewPayload {
	auctionId: number;
	amount: number;
	bidder: User;
	bidCount: number;
	endsAt: string;
}

/** `bid:outbid`, to room `user:{previousLeaderId}`. */
export interface BidOutbidPayload {
	auctionId: number;
	title: string;
	amount: number;
	bidder: User;
}

/** `auction:ended`, to room `auction:{id}` (emitted from Phase 5). */
export interface AuctionEndedPayload {
	auctionId: number;
	winner: User | null;
	finalPrice: number | null;
	status: 'ended' | 'unsold';
}

/** `notification:new`, to room `user:{id}` (emitted from Phase 5). */
export interface NotificationNewPayload {
	notification: Notification;
	unreadCount: number;
}
