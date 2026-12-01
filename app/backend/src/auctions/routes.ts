import { Router } from 'express';
import { z } from 'zod';
import {
	AUCTION_SORTS,
	AUCTION_STATUSES,
	CATEGORIES,
	DEFAULT_AUCTION_SORT,
	DEFAULT_AUCTION_STATUS,
	PAGE_SIZE,
} from '@auction/shared';
import type { AuctionDetail, AuctionDetailResponse, AuctionSummary, Bid, Paged } from '@auction/shared';
import { HttpError } from '../errors';
import { parseOrThrow } from '../validation';
import type { AuctionRepo, DetailRow, LiveAuction, LiveStore, SummaryRow } from './types';

const INT32_MAX = 2_147_483_647;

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

function toSummary(row: SummaryRow, live: LiveAuction | undefined): AuctionSummary {
	// Live values only matter while running; finished auctions are final in Postgres.
	const useLive = row.status === 'active' && live !== undefined;
	return {
		id: row.id,
		title: row.title,
		category: row.category,
		status: row.status,
		image: row.image,
		startPrice: row.startPrice,
		currentPrice: useLive ? live.currentPrice : row.currentPrice,
		bidCount: useLive ? live.bidCount : row.bidCount,
		endsAt: (useLive ? live.endsAt : row.endsAt).toISOString(),
		seller: { id: row.seller.id, name: row.seller.name, avatar: row.seller.avatar },
	};
}

export function toDetail(row: DetailRow, live: LiveAuction | undefined, serverTime: Date): AuctionDetail {
	let currentPrice = row.currentPrice;
	let bidCount = row.bidCount;
	let endsAt = row.endsAt;
	let status = row.status;
	let leaderId: number | null;

	if (row.status === 'active') {
		if (live) {
			currentPrice = live.currentPrice;
			bidCount = live.bidCount;
			endsAt = live.endsAt;
			status = live.status ?? row.status;
			leaderId = live.leaderId;
		} else {
			console.warn(`auction ${row.id} is active but its Redis hash is missing; serving Postgres values`);
			leaderId = row.lastBidderId;
		}
	} else {
		// ended: the winner is the leader and final_price is the price; unsold: nobody leads.
		if (row.status === 'ended' && row.finalPrice !== null) currentPrice = row.finalPrice;
		leaderId = row.status === 'ended' ? row.winnerId : null;
	}

	const ended = row.status === 'ended';
	return {
		id: row.id,
		title: row.title,
		description: row.description,
		category: row.category,
		status,
		images: row.images.map((i) => ({ url: i.url, position: i.position })),
		startPrice: row.startPrice,
		minIncrement: row.minIncrement,
		currentPrice,
		bidCount,
		endsAt: endsAt.toISOString(),
		createdAt: row.createdAt.toISOString(),
		leaderId,
		winner: ended && row.winner ? { id: row.winner.id, name: row.winner.name, avatar: row.winner.avatar } : null,
		finalPrice: ended ? row.finalPrice : null,
		seller: {
			id: row.seller.id,
			name: row.seller.name,
			avatar: row.seller.avatar,
			memberSince: row.seller.createdAt.toISOString(),
			auctionsSold: row.seller.auctionsSold,
		},
		serverTime: serverTime.toISOString(),
	};
}

export interface AuctionsDeps {
	repo: AuctionRepo;
	live: LiveStore;
	/** Injected so tests can pin serverTime. */
	now?: () => Date;
}

export function createAuctionsRouter({ repo, live, now = () => new Date() }: AuctionsDeps): Router {
	const router = Router();

	router.get('/', async (req, res) => {
		const filters = parseOrThrow(listQuerySchema, req.query);
		const { q, ...rest } = filters;
		const { rows, total } = await repo.list(q ? { ...rest, q } : rest);
		const activeIds = rows.filter((r) => r.status === 'active').map((r) => r.id);
		const liveById = activeIds.length > 0 ? await live.getMany(activeIds) : new Map<number, LiveAuction>();
		const body: Paged<AuctionSummary> = {
			items: rows.map((r) => toSummary(r, liveById.get(r.id))),
			page: filters.page,
			pageSize: PAGE_SIZE,
			total,
		};
		res.json(body);
	});

	router.get('/:id', async (req, res) => {
		const id = parseId(req.params.id);
		const row = await repo.findDetail(id);
		if (!row) throw new HttpError(404, 'not_found', 'Auction not found');
		const liveAuction = row.status === 'active' ? (await live.getMany([id])).get(id) : undefined;
		const body: AuctionDetailResponse = { auction: toDetail(row, liveAuction, now()) };
		res.json(body);
	});

	router.get('/:id/bids', async (req, res) => {
		const id = parseId(req.params.id);
		const { page: pageNo } = parseOrThrow(pageQuerySchema, req.query);
		const result = await repo.listBids(id, pageNo);
		if (!result) throw new HttpError(404, 'not_found', 'Auction not found');
		const body: Paged<Bid> = {
			items: result.rows.map((b) => ({
				id: b.id,
				auctionId: b.auctionId,
				amount: b.amount,
				createdAt: b.createdAt.toISOString(),
				user: { id: b.user.id, name: b.user.name, avatar: b.user.avatar },
			})),
			page: pageNo,
			pageSize: PAGE_SIZE,
			total: result.total,
		};
		res.json(body);
	});

	return router;
}
