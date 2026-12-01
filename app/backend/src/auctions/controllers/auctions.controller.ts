import type { RequestHandler } from 'express';
import { z } from 'zod';
import {
	AUCTION_SORTS,
	AUCTION_STATUSES,
	CATEGORIES,
	DEFAULT_AUCTION_SORT,
	DEFAULT_AUCTION_STATUS,
	IMAGE_FIELD_NAME,
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_TITLE_LENGTH,
	MIN_DESCRIPTION_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
	MIN_TITLE_LENGTH,
	PAGE_SIZE,
} from '@auction/shared';
import type { AuctionDetailResponse, CreateAuctionResponse } from '@auction/shared';
import { HttpError } from '../../errors';
import { parseOrThrow } from '../../validation';
import type { AuctionsService } from '../services/auctions.service';
import { toDetail } from '../services/auctions.service';
import type { CreateAuctionDeps } from '../services/createAuction.service';
import { createAuction } from '../services/createAuction.service';
import { sniffImageType } from '../imageType';

const INT32_MAX = 2_147_483_647;
const DAY_MS = 24 * 3600_000;

/** Digits only, so "1.5", "-1", "1e3" and " 5" are all rejected instead of silently coerced. */
const uint = (max: number) =>
	z
		.string()
		.regex(/^\d+$/, 'must be a non-negative integer')
		.transform(Number)
		.pipe(z.number().max(max, 'too large'));

const page = uint(Number.MAX_SAFE_INTEGER / PAGE_SIZE).pipe(z.number().min(1, 'must be >= 1'));

const listQuerySchema = z
	.object({
		category: z.enum(CATEGORIES).optional(),
		status: z.enum(AUCTION_STATUSES).default(DEFAULT_AUCTION_STATUS),
		q: z
			.string()
			.max(100)
			// Postgres rejects NUL (\u0000) in text parameters, which would surface as a 500.
			.refine((s) => !s.includes('\u0000'), 'must not contain NUL characters')
			.transform((s) => s.trim())
			.optional(),
		// Prices are compared with integer columns, so they must fit in int32.
		minPrice: uint(INT32_MAX).optional(),
		maxPrice: uint(INT32_MAX).optional(),
		sort: z.enum(AUCTION_SORTS).default(DEFAULT_AUCTION_SORT),
		page: page.default(1),
	})
	.superRefine((v, ctx) => {
		if (v.minPrice !== undefined && v.maxPrice !== undefined && v.minPrice > v.maxPrice) {
			ctx.addIssue({ code: 'custom', path: ['minPrice'], message: 'must be <= maxPrice' });
		}
	});

const pageQuerySchema = z.object({ page: page.default(1) });

/** Positive int32 or a 404: a non-numeric id can never exist. */
function parseId(raw: string): number {
	if (!/^\d+$/.test(raw)) throw new HttpError(404, 'not_found', 'Auction not found');
	const id = Number(raw);
	if (id < 1 || id > INT32_MAX) throw new HttpError(404, 'not_found', 'Auction not found');
	return id;
}

// Date and time with an explicit zone; a bare date or an epoch number is ambiguous and is rejected.
const ISO_DATETIME = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;

/** Digits only, same rule as `uint`, with the minimum from api.md. */
const cents = (min: number) =>
	z
		.string()
		.regex(/^\d+$/, 'must be a whole number of cents')
		.transform(Number)
		.pipe(z.number().min(min, `must be >= ${min}`).max(INT32_MAX, 'too large'));

// Postgres rejects NUL (\u0000) in text parameters, which would surface as a 500.
const noNul = (s: string) => !s.includes('\u0000');

/** Built per request because the endsAt window depends on the clock. */
function createFieldsSchema(now: Date, minAuctionSeconds: number) {
	const earliest = now.getTime() + minAuctionSeconds * 1000;
	const latest = now.getTime() + MAX_AUCTION_DURATION_DAYS * DAY_MS;
	return z.object({
		title: z
			.string()
			.trim()
			.min(MIN_TITLE_LENGTH, `must be at least ${MIN_TITLE_LENGTH} characters`)
			.max(MAX_TITLE_LENGTH, `must be at most ${MAX_TITLE_LENGTH} characters`)
			.refine(noNul, 'must not contain NUL characters'),
		// Missing is the same as empty: MIN_DESCRIPTION_LENGTH is 0.
		description: z
			.string()
			.trim()
			.min(MIN_DESCRIPTION_LENGTH)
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

export interface AuctionsController {
	list: RequestHandler;
	detail: RequestHandler;
	bids: RequestHandler;
	/** Present only when the router was given the create dependencies. */
	create?: RequestHandler;
}

export interface CreateControllerDeps {
	/** MIN_AUCTION_SECONDS from the config (dev knob, default 300). */
	minAuctionSeconds: number;
	creator: CreateAuctionDeps;
}

/** HTTP side only: validate the request, call a service, choose the status code and the body key. */
export function createAuctionsController(service: AuctionsService, create?: CreateControllerDeps): AuctionsController {
	const controller: AuctionsController = {
		async list(req, res) {
			res.json(await service.list(parseOrThrow(listQuerySchema, req.query)));
		},

		async detail(req, res) {
			const body: AuctionDetailResponse = { auction: await service.detail(parseId(req.params.id as string)) };
			res.json(body);
		},

		async bids(req, res) {
			const id = parseId(req.params.id as string);
			const { page: pageNo } = parseOrThrow(pageQuerySchema, req.query);
			res.json(await service.bids(id, pageNo));
		},
	};

	if (create) {
		const { minAuctionSeconds, creator } = create;
		controller.create = async (req, res) => {
			const details: Record<string, string> = {};

			const parsed = createFieldsSchema(creator.now(), minAuctionSeconds).safeParse({ ...req.body });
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
		};
	}

	return controller;
}
