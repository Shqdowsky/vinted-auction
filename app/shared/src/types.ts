// Mirrors api.md v0.1.2. Money is an integer in cents. Timestamps are ISO 8601 UTC strings.
import type { CATEGORIES, AUCTION_STATUSES } from './constants';
import type { ErrorCode } from './errors';

export type Category = (typeof CATEGORIES)[number];
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];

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
