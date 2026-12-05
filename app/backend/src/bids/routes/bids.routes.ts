import { Router } from 'express';
import { requireAuth } from '../../auth/middleware';
import { createBidsController } from '../controllers/bids.controller';
import { createBidsService } from '../services/bids.service';
import type { BidsServiceDeps } from '../services/bids.service';

export interface BidsDeps extends BidsServiceDeps {
	jwtSecret: string;
}

/** Mounted at `/auctions` next to the auctions router; it only adds `POST /:id/bids`. */
export function createBidsRouter(deps: BidsDeps): Router {
	const router = Router();
	const controller = createBidsController(createBidsService(deps));

	router.post('/:id/bids', requireAuth(deps.jwtSecret), controller.place);

	return router;
}
