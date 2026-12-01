import { Router } from 'express';
import type { RequestHandler } from 'express';
import multer from 'multer';
import { z } from 'zod';
import {
	CATEGORIES,
	IMAGE_FIELD_NAME,
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TITLE_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
	MIN_TITLE_LENGTH,
} from '@auction/shared';
import type { CreateAuctionResponse } from '@auction/shared';
import { requireAuth } from '../auth/middleware';
import { HttpError } from '../errors';
import { createAuction } from './createAuction';
import type { CreateAuctionDeps } from './createAuction';
import { sniffImageType } from './imageType';
import { toDetail } from './routes';

const INT32_MAX = 2_147_483_647; // price columns are int32
const DAY_MS = 24 * 3600_000;
// Date and time with an explicit zone; a bare date or an epoch number is ambiguous and is rejected.
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Digits only, so "12.5", "1e3", " 5", "-1" and "" are rejected instead of silently coerced. */
const cents = (min: number) =>
	z
		.string()
		.regex(/^\d+$/, 'must be a whole number of cents')
		.transform(Number)
		.pipe(z.number().min(min, `must be >= ${min}`).max(INT32_MAX, 'too large'));

// Postgres rejects NUL (\u0000) in text parameters, which would surface as a 500.
const noNul = (s: string) => !s.includes('\u0000');

/** Built per request because the endsAt window depends on the clock. */
function fieldsSchema(now: Date, minAuctionSeconds: number) {
	const earliest = now.getTime() + minAuctionSeconds * 1000;
	const latest = now.getTime() + MAX_AUCTION_DURATION_DAYS * DAY_MS;
	return z.object({
		title: z
			.string()
			.trim()
			.min(MIN_TITLE_LENGTH, `must be at least ${MIN_TITLE_LENGTH} characters`)
			.max(MAX_TITLE_LENGTH, `must be at most ${MAX_TITLE_LENGTH} characters`)
			.refine(noNul, 'must not contain NUL characters'),
		// Missing is the same as empty: 0 characters is allowed.
		description: z
			.string()
			.trim()
			.max(MAX_DESCRIPTION_LENGTH, `must be at most ${MAX_DESCRIPTION_LENGTH} characters`)
			.refine(noNul, 'must not contain NUL characters')
			.optional()
			.transform((v) => v ?? ''),
		category: z.enum(CATEGORIES),
		startPrice: cents(MIN_START_PRICE),
		minIncrement: cents(MIN_INCREMENT),
		endsAt: z
			.string()
			.superRefine((s, ctx) => {
				const m = ISO_DATETIME.exec(s);
				const ms = Date.parse(s);
				// Date.parse can roll "02-31" over to March in some engines; compare the day to catch that.
				const rolledOver = m !== null && new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)).getUTCDate() !== +m[3]!;
				if (!m || Number.isNaN(ms) || rolledOver) {
					ctx.addIssue({ code: 'custom', message: 'must be an ISO 8601 date and time with a zone' });
				} else if (ms < earliest) {
					ctx.addIssue({ code: 'custom', message: `must be at least ${minAuctionSeconds} seconds from now` });
				} else if (ms > latest) {
					ctx.addIssue({ code: 'custom', message: `must be at most ${MAX_AUCTION_DURATION_DAYS} days from now` });
				}
			})
			.transform((s) => new Date(s)),
	});
}

/**
 * Up to 25 MB (5 files x 5 MB) is held in memory per request. shortcut: switch to disk storage if uploads grow.
 * Memory storage is what lets us write nothing to disk until every field and every file has passed validation.
 */
const upload = multer({
	storage: multer.memoryStorage(),
	limits: {
		files: MAX_IMAGES,
		fileSize: MAX_IMAGE_BYTES, // a file of exactly this size is accepted
		fields: 10, // 6 are used; a little headroom, but not unbounded
		fieldSize: 16 * 1024, // 2000 characters of description is at most 8 KB in UTF-8
		parts: MAX_IMAGES + 10,
	},
}).fields([{ name: IMAGE_FIELD_NAME, maxCount: MAX_IMAGES }]);

/** multer's own errors (and busboy's parse errors) are the client's fault: always 400 JSON, never 500 or HTML. */
function toHttpError(err: unknown): HttpError {
	if (err instanceof multer.MulterError) {
		switch (err.code) {
			case 'LIMIT_FILE_SIZE':
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images: `each image must be at most ${MAX_IMAGE_BYTES / (1024 * 1024)} MB`,
				});
			case 'LIMIT_FILE_COUNT':
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images: `at most ${MAX_IMAGES} images`,
				});
			case 'LIMIT_UNEXPECTED_FILE':
				// With maxCount set, a 6th file in the right field lands here too.
				return new HttpError(400, 'validation_error', 'Invalid request', {
					images:
						err.field === IMAGE_FIELD_NAME
							? `at most ${MAX_IMAGES} images`
							: `unexpected file field, use "${IMAGE_FIELD_NAME}"`,
				});
			default:
				return new HttpError(400, 'validation_error', 'Invalid request', { _: 'too many or too large form fields' });
		}
	}
	return new HttpError(400, 'validation_error', 'Invalid request', { _: 'malformed multipart body' });
}

const receiveUpload: RequestHandler = (req, res, next) => {
	upload(req, res, (err: unknown) => next(err ? toHttpError(err) : undefined));
};

export interface CreateRouterDeps {
	jwtSecret: string;
	/** MIN_AUCTION_SECONDS from the config (dev knob, default 300). */
	minAuctionSeconds: number;
	creator: CreateAuctionDeps;
}

export function createCreateAuctionRouter({ jwtSecret, minAuctionSeconds, creator }: CreateRouterDeps): Router {
	const router = Router();

	// Auth first: a missing or invalid token is a 401 before multer reads a single byte of the body.
	router.post('/', requireAuth(jwtSecret), receiveUpload, async (req, res) => {
		const details: Record<string, string> = {};

		const parsed = fieldsSchema(creator.now(), minAuctionSeconds).safeParse({ ...req.body });
		if (!parsed.success) {
			for (const issue of parsed.error.issues) details[issue.path.join('.') || '_'] ??= issue.message;
		}

		const uploaded = (req.files as Record<string, Express.Multer.File[]> | undefined)?.[IMAGE_FIELD_NAME] ?? [];
		const images: Array<{ data: Buffer; ext: string }> = [];
		if (uploaded.length === 0) {
			details.images = 'at least 1 image is required';
		}
		uploaded.forEach((file, i) => {
			// The real bytes decide; file.mimetype and file.originalname are client-controlled text.
			const type = sniffImageType(file.buffer);
			if (!type) details.images ??= `image ${i + 1} must be a jpeg, png or webp file`;
			else images.push({ data: file.buffer, ext: type.ext });
		});

		if (!parsed.success || Object.keys(details).length > 0) {
			throw new HttpError(400, 'validation_error', 'Invalid request', details);
		}

		// Everything is valid; only now does anything touch Postgres, Redis, BullMQ or the disk.
		const { row, live } = await createAuction(creator, {
			sellerId: req.userId!,
			fields: parsed.data,
			images,
		});
		const body: CreateAuctionResponse = { auction: toDetail(row, live, creator.now()) };
		res.status(201).json(body);
	});

	return router;
}
