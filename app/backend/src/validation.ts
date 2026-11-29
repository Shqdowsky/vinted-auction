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
