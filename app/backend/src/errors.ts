import type { ErrorCode } from '@auction/shared';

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
