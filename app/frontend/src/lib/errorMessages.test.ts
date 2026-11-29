import { ERROR_CODES } from '@auction/shared';
import { describe, expect, it } from 'vitest';
import { parseApiError } from './apiError';
import { errorMessage } from './errorMessages';

describe('errorMessage', () => {
	it.each(ERROR_CODES)('has a human message for %s', (code) => {
		const msg = errorMessage({ code });
		expect(msg.length).toBeGreaterThan(5);
		expect(msg).not.toBe(code);
	});

	it('has messages for the specific auth codes', () => {
		expect(errorMessage({ code: 'invalid_credentials' })).toBe('Wrong email or password.');
		expect(errorMessage({ code: 'email_taken' })).toBe('An account with this email already exists.');
	});

	it('includes the minimum amount for bid_too_low, formatted in euros', () => {
		expect(errorMessage({ code: 'bid_too_low', details: { minAmount: 1250 } })).toBe('Your bid is too low. The minimum bid is €12.50.');
	});

	it('falls back for bid_too_low without details', () => {
		expect(errorMessage({ code: 'bid_too_low' })).toBe('Your bid is too low.');
	});

	it('includes the wait time for rate_limited', () => {
		expect(errorMessage({ code: 'rate_limited', details: { retryAfterSeconds: 42 } })).toBe('Too many bids. Try again in 42 seconds.');
	});

	it('handles network errors and unknown codes', () => {
		expect(errorMessage({ code: 'network' })).toBe('Could not reach the server. Please try again.');
	});
});

describe('parseApiError', () => {
	it('reads the error code and details from the body', () => {
		expect(parseApiError({ status: 400, data: { error: 'bid_too_low', details: { minAmount: 5 } } })).toEqual({
			code: 'bid_too_low',
			details: { minAmount: 5 },
		});
	});

	it('maps a fetch failure to network', () => {
		expect(parseApiError({ status: 'FETCH_ERROR', error: 'x' })).toEqual({ code: 'network' });
	});

	it('maps anything else to internal_error', () => {
		expect(parseApiError({ status: 500, data: 'oops' })).toEqual({ code: 'internal_error' });
		expect(parseApiError(undefined)).toEqual({ code: 'internal_error' });
	});
});
