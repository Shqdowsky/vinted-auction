import { createServer } from 'node:http';
import path from 'node:path';
import { BID_RATE_WINDOW_SECONDS } from '@auction/shared';
import { Queue } from 'bullmq';
import { createApp } from './app';
import { createDiskFileStore, createPgAuctionWriter } from './auctions/createAdapters';
import { createAuctionsRouter } from './auctions/routes/auctions.routes';
import { createPgAuctionRepo } from './auctions/pgRepo';
import { createAuthRouter } from './auth/routes/auth.routes';
import { createPgBidStore } from './bids/pgBidStore';
import { createBidsRouter } from './bids/routes/bids.routes';
import { createPgUserRepo } from './auth/userRepo';
import { getConfig } from './config';
import { createPool } from './config/pg';
import { createRedis } from './config/redis';
import { createHealthCheck } from './health/services/health.service';
import { createBullEndJobs } from './redis/auctions/endJobs';
import { createRedisLiveStore } from './redis/auctions/liveStore';
import { createRedisLiveWriter } from './redis/auctions/liveWriter';
import { createRedisBidScripts } from './redis/bids/bidScripts';
import { createRedisBidRateLimiter } from './redis/bids/rateLimiter';
import { END_QUEUE } from './redis/keys';
import { createAuctionLookup } from './redis/live/auctionLookup';
import { createLiveServer } from './socket';

const config = getConfig(); // throws a clear message when a required variable is missing
const pool = createPool(config);
const redis = createRedis(config);
const endQueue = new Queue(END_QUEUE, { connection: redis });
const uploadsDir = path.resolve(process.cwd(), 'uploads');

// Socket.IO takes over the server's 'request' listeners when it attaches, so the Express app must already be the
// handler then. `app` is defined below and only used once a request arrives, after listen().
const httpServer = createServer((req, res) => app(req, res));
const live = createLiveServer(httpServer, {
	corsOrigin: config.corsOrigin,
	jwtSecret: config.jwtSecret,
	auctions: createAuctionLookup(redis, pool),
});

const app = createApp({
	corsOrigin: config.corsOrigin,
	uploadsDir,
	health: createHealthCheck(pool, redis),
	routes: [
		['/auth', createAuthRouter({ repo: createPgUserRepo(pool), jwtSecret: config.jwtSecret })],
		[
			'/auctions',
			createAuctionsRouter({
				repo: createPgAuctionRepo(pool),
				live: createRedisLiveStore(redis),
				create: {
					jwtSecret: config.jwtSecret,
					minAuctionSeconds: config.minAuctionSeconds,
					creator: {
						writer: createPgAuctionWriter(pool),
						live: createRedisLiveWriter(redis),
						jobs: createBullEndJobs(endQueue),
						files: createDiskFileStore(uploadsDir),
						now: () => new Date(),
					},
				},
			}),
		],
		[
			'/auctions',
			createBidsRouter({
				jwtSecret: config.jwtSecret,
				scripts: createRedisBidScripts(redis),
				limiter: createRedisBidRateLimiter(redis, { limit: config.bidRateLimit, windowSeconds: BID_RATE_WINDOW_SECONDS }),
				store: createPgBidStore(pool),
				events: live.events,
			}),
		],
	],
});

httpServer.listen(config.port, () => {
	console.log(`API listening on http://localhost:${config.port}`);
});

async function shutdown(): Promise<void> {
	// Stops the time:sync timer, disconnects the sockets and closes the HTTP server.
	await Promise.allSettled([live.close(), endQueue.close(), pool.end(), redis.quit()]);
	process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
