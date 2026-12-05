import type { ErrorCode } from '@auction/shared';
import type { ParsedError } from './apiError';
import { formatMoney } from './format';

/** Typed against ErrorCode so a new code in @auction/shared fails the typecheck until it has a message. */
const MESSAGES: Record<ErrorCode | 'network', string> = {
	validation_error: 'Please check the highlighted fields.',
	unauthorized: 'Please log in to continue.',
	not_found: 'We could not find what you were looking for.',
	internal_error: 'Something went wrong. Please try again.',
	email_taken: 'An account with this email already exists.',
	invalid_credentials: 'Wrong email or password.',
	bid_too_low: 'Your bid is too low.',
	own_auction: 'You cannot bid on your own auction.',
	auction_ended: 'This auction has ended.',
	already_leading: 'You are already the highest bidder.',
	rate_limited: 'Too many bids. Please wait a moment.',
	too_many_rooms: 'You are watching too many auctions at once.',
	network: 'Could not reach the server. Please try again.',
};

function numberDetail(details: unknown, key: string): number | null {
	const v = (details as Record<string, unknown> | undefined)?.[key];
	return typeof v === 'number' ? v : null;
}

export function errorMessage(e: ParsedError): string {
	if (e.code === 'bid_too_low') {
		const min = numberDetail(e.details, 'minAmount');
		if (min !== null) return `Your bid is too low. The minimum bid is ${formatMoney(min)}.`;
	}
	if (e.code === 'rate_limited') {
		const s = numberDetail(e.details, 'retryAfterSeconds');
		if (s !== null) return `Too many bids. Try again in ${s} ${s === 1 ? 'second' : 'seconds'}.`;
	}
	return MESSAGES[e.code] ?? MESSAGES.internal_error;
}
