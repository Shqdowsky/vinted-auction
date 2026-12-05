import { PAGE_SIZE } from '@auction/shared';
import { z } from 'zod';
import { HttpError } from './errors';

/** `?page=`: digits only (so "1.5", "-1" and "1e3" are rejected), 1-based, and small enough that the OFFSET stays exact. */
export const pageParam = z
	.string()
	.regex(/^\d+$/, 'must be a non-negative integer')
	.transform(Number)
	.pipe(z.number().min(1, 'must be >= 1').max(Number.MAX_SAFE_INTEGER / PAGE_SIZE, 'too large'));

/** Parses `data` or throws 400 validation_error with `details: { field: "reason" }` (first reason per field). */
export function parseOrThrow<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
	const result = schema.safeParse(data);
	if (result.success) return result.data;
	const details: Record<string, string> = {};
	for (const issue of result.error.issues) {
		const field = issue.path.join('.') || '_';
		details[field] ??= issue.message;
	}
	throw new HttpError(400, 'validation_error', 'Invalid request', details);
}

/** A `:id` path segment: digits only and within int32, anything else is simply "no such thing" (404). */
function parsePathId(raw: string, message: string): number {
	const id = /^\d+$/.test(raw) ? Number(raw) : 0;
	if (id < 1 || id > 2_147_483_647) throw new HttpError(404, 'not_found', message);
	return id;
}

export const parseAuctionId = (raw: string): number => parsePathId(raw, 'Auction not found');
export const parseNotificationId = (raw: string): number => parsePathId(raw, 'Notification not found');
