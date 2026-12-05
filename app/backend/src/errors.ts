import type { ErrorCode } from '@auction/shared';

/**
 * A validly signed token whose user row is gone. Data access throws it when a write hits a foreign key to `users`
 * (see db/userFk.ts); the central error handler answers 401, same as GET /auth/me (api.md section 0).
 * Services only need to clean up and let it pass.
 */
export class UserNotFoundError extends Error {
	constructor() {
		super('user_not_found');
		this.name = 'UserNotFoundError';
	}
}

/** Thrown anywhere in a request; the central error handler turns it into `{ error, message?, details? }`. */
export class HttpError extends Error {
	constructor(
		readonly status: number,
		readonly code: ErrorCode,
		message?: string,
		readonly details?: unknown,
	) {
		super(message ?? code);
		this.name = 'HttpError';
	}
}
