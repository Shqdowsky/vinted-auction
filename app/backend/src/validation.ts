import type { z } from 'zod';
import { HttpError } from './errors';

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

/** `:id` path segment of an auction: digits only and within int32, anything else is simply "no such auction" (404). */
export function parseAuctionId(raw: string): number {
	if (!/^\d+$/.test(raw)) throw new HttpError(404, 'not_found', 'Auction not found');
	const id = Number(raw);
	if (id < 1 || id > 2_147_483_647) throw new HttpError(404, 'not_found', 'Auction not found');
	return id;
}
