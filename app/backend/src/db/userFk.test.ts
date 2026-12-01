import { describe, expect, it } from 'vitest';
import { UserNotFoundError } from '../errors';
import { rethrowUserFkViolation } from './userFk';

const pgError = (code: string, constraint: string) => Object.assign(new Error('pg'), { code, constraint });

describe('rethrowUserFkViolation', () => {
	it.each(['auctions_seller_id_fkey', 'bids_user_id_fkey'])('turns a foreign-key violation on %s into UserNotFoundError', (c) => {
		expect(() => rethrowUserFkViolation(pgError('23503', c))).toThrow(UserNotFoundError);
	});

	it('rethrows a foreign-key violation on a different table untouched', () => {
		const err = pgError('23503', 'auction_images_auction_id_fkey');
		expect(() => rethrowUserFkViolation(err)).toThrow(err);
	});

	it('rethrows other Postgres errors untouched (unique violation)', () => {
		const err = pgError('23505', 'auctions_seller_id_fkey');
		expect(() => rethrowUserFkViolation(err)).toThrow(err);
	});

	it('rethrows non-Postgres values untouched', () => {
		expect(() => rethrowUserFkViolation('boom')).toThrow('boom');
	});
});
