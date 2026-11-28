// Every error code that appears in api.md. Clients switch on `error`, never on `message`.

export const ERROR_CODES = [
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
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];
