import type { ErrorBody, ErrorCode } from '@auction/shared';

export interface ParsedError {
	code: ErrorCode | 'network';
	details?: unknown;
}

/** Reads the api.md error body out of an RTK Query error. Clients switch on `error`, never on `message`. */
export function parseApiError(err: unknown): ParsedError {
	const data = (err as { data?: Partial<ErrorBody> } | undefined)?.data;
	if (data && typeof data.error === 'string') return { code: data.error, details: data.details };
	const status = (err as { status?: unknown } | undefined)?.status;
	if (status === 'FETCH_ERROR' || status === 'TIMEOUT_ERROR') return { code: 'network' };
	return { code: 'internal_error' };
}
