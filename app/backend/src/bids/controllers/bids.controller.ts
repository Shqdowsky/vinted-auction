import type { RequestHandler } from 'express';
import { z } from 'zod';
import { MAX_BID_AMOUNT } from '@auction/shared';
import type { PlaceBidResponse } from '@auction/shared';
import { parseAuctionId, parseOrThrow } from '../../validation';
import type { BidsService } from '../services/bids.service';

// JSON numbers only: "700" (a string), 700.5, 0, negatives and anything above int32 are all rejected.
// `amount` is integer cents and lands in a Postgres integer column, hence the int32 ceiling.
const bodySchema = z.object({
	amount: z.number('must be a number').int('must be a whole number of cents').positive('must be positive').max(MAX_BID_AMOUNT, 'too large'),
});

export interface BidsController {
	place: RequestHandler;
}

export function createBidsController(service: BidsService): BidsController {
	return {
		async place(req, res) {
			// Order is part of the contract (task B4.3): auth (route) -> body -> id -> rate limit (service) -> Lua.
			// So a malformed body never costs the user a rate-limit hit, and neither does a bad id.
			const { amount } = parseOrThrow(bodySchema, req.body);
			const auctionId = parseAuctionId(req.params.id as string);
			// The bidder is always the authenticated user, never something the client sends.
			const body: PlaceBidResponse = await service.placeBid({ auctionId, userId: req.userId!, amount });
			res.status(201).json(body);
		},
	};
}
