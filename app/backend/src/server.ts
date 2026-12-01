import path from 'node:path';
import { Queue } from 'bullmq';
import { createApp } from './app';
import { createBullEndJobs, createDiskFileStore, createPgAuctionWriter, createRedisLiveWriter } from './auctions/createAdapters';
import { createCreateAuctionRouter } from './auctions/createRoutes';
import { createAuctionsRouter } from './auctions/routes';
import { createPgAuctionRepo } from './auctions/pgRepo';
import { createRedisLiveStore } from './auctions/liveStore';
import { createAuthRouter } from './auth/routes';
import { createPgUserRepo } from './auth/userRepo';
import { getConfig } from './config';
import { createPool } from './config/pg';
import { createRedis } from './config/redis';
import { END_QUEUE } from './db/jobs';
import { createHealthCheck } from './health';

const config = getConfig(); // throws a clear message when a required variable is missing
const pool = createPool(config);
const redis = createRedis(config);
const endQueue = new Queue(END_QUEUE, { connection: redis });
const uploadsDir = path.resolve(process.cwd(), 'uploads');

const app = createApp({
	corsOrigin: config.corsOrigin,
	uploadsDir,
	health: createHealthCheck(pool, redis),
	routes: [
		['/auth', createAuthRouter({ repo: createPgUserRepo(pool), jwtSecret: config.jwtSecret })],
		['/auctions', createAuctionsRouter({ repo: createPgAuctionRepo(pool), live: createRedisLiveStore(redis) })],
		[
			'/auctions',
			createCreateAuctionRouter({
				jwtSecret: config.jwtSecret,
				minAuctionSeconds: config.minAuctionSeconds,
				creator: {
					writer: createPgAuctionWriter(pool),
					live: createRedisLiveWriter(redis),
					jobs: createBullEndJobs(endQueue),
					files: createDiskFileStore(uploadsDir),
					now: () => new Date(),
				},
			}),
		],
	],
});

const server = app.listen(config.port, () => {
	console.log(`API listening on http://localhost:${config.port}`);
});

async function shutdown(): Promise<void> {
	server.close();
	await Promise.allSettled([endQueue.close(), pool.end(), redis.quit()]);
	process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
