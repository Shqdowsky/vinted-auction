import { Router } from 'express';
import { requireAuth } from '../../auth/middleware';
import { createAuctionsController } from '../controllers/auctions.controller';
import type { CreateControllerDeps } from '../controllers/auctions.controller';
import { createAuctionsService } from '../services/auctions.service';
import type { AuctionsServiceDeps } from '../services/auctions.service';
import { receiveUpload } from '../uploadMiddleware';

export interface AuctionsDeps extends AuctionsServiceDeps {
	/** Only needed for POST /auctions; without it that route is not mounted. */
	create?: CreateControllerDeps & { jwtSecret: string };
}

export function createAuctionsRouter(deps: AuctionsDeps): Router {
	const router = Router();
	const controller = createAuctionsController(createAuctionsService(deps), deps.create);

	router.get('/', controller.list);
	// Auth first: a missing or invalid token is a 401 before multer reads a single byte of the body.
	if (controller.create && deps.create) {
		router.post('/', requireAuth(deps.create.jwtSecret), receiveUpload, controller.create);
	}
	router.get('/:id', controller.detail);
	router.get('/:id/bids', controller.bids);

	return router;
}
