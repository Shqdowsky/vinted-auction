import { describe, expect, it } from 'vitest';
import {
	ANTI_SNIPING_SECONDS,
	BID_RATE_LIMIT,
	BID_RATE_WINDOW_SECONDS,
	CATEGORIES,
	ERROR_CODES,
	PAGE_SIZE,
} from './index';
import type { AuthResponse, ErrorBody, LoginRequest, RegisterRequest, User, UserSelf } from './index';

describe('@auction/shared constants', () => {
	it('lists the seven categories from api.md', () => {
		expect([...CATEGORIES]).toEqual(['women', 'men', 'kids', 'home', 'electronics', 'hobbies', 'sports']);
	});

	it('uses page size 20, 120s anti-sniping and 5 bids per 60s', () => {
		expect(PAGE_SIZE).toBe(20);
		expect(ANTI_SNIPING_SECONDS).toBe(120);
		expect(BID_RATE_LIMIT).toBe(5);
		expect(BID_RATE_WINDOW_SECONDS).toBe(60);
	});
});

describe('@auction/shared error codes', () => {
	it('contains exactly the codes named in api.md', () => {
		expect([...ERROR_CODES].sort()).toEqual(
			[
				'validation_error',
				'unauthorized',
				'not_found',
				'internal_error',
				'email_taken',
				'invalid_credentials',
				'bid_too_low',
				'own_auction',
				'auction_ended',
				'already_leading',
				'rate_limited',
				'too_many_rooms',
			].sort(),
		);
	});
});

describe('@auction/shared types', () => {
	it('compiles the auth shapes from api.md', () => {
		const user: User = { id: 1, name: 'Ann', avatar: null };
		const self: UserSelf = { ...user, email: 'a@b.co', createdAt: '2026-11-27T14:00:00.000Z' };
		const register: RegisterRequest = { name: 'Ann', email: 'a@b.co', password: 'password123' };
		const login: LoginRequest = { email: 'a@b.co', password: 'password123' };
		const res: AuthResponse = { token: 't', user: self };
		const err: ErrorBody = { error: 'email_taken' };
		expect([register, login, res, err].length).toBe(4);
	});
});
