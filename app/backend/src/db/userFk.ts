import { UserNotFoundError } from '../errors';

// Postgres names the foreign keys `<table>_<column>_fkey`. The acting user is `seller_id` (auctions) or `user_id`
// (bids). `winner_id` is deliberately not matched: it is set by the end-of-auction worker, not by a request.
const USER_FK = /_(seller_id|user_id)_fkey$/;

/**
 * Call in the catch block of EVERY query that writes the authenticated user's id. A foreign-key violation (23503)
 * on a user column means the token is valid but the user no longer exists: that is a 401, not a 500.
 * Matching the exact constraint (not just 23503) keeps a missing auction or any other broken reference a real bug.
 * Checking the error instead of running a SELECT first costs no extra query and cannot race with a deletion.
 * Always throws: either UserNotFoundError or the original error.
 */
export function rethrowUserFkViolation(err: unknown): never {
	const e = err as { code?: string; constraint?: string } | null;
	if (e && e.code === '23503' && typeof e.constraint === 'string' && USER_FK.test(e.constraint)) {
		throw new UserNotFoundError();
	}
	throw err;
}
