import path from 'node:path';
import { createApp } from './app';
import { createAuctionsRouter } from './auctions/routes';
import { createPgAuctionRepo } from './auctions/pgRepo';
import { createRedisLiveStore } from './auctions/liveStore';
import { createAuthRouter } from './auth/routes';
import { createPgUserRepo } from './auth/userRepo';
import { getConfig } from './config';
import { createPool } from './config/pg';
import { createRedis } from './config/redis';
import { createHealthCheck } from './health';

const config = getConfig(); // throws a clear message when a required variable is missing
const pool = createPool(config);
const redis = createRedis(config);

const app = createApp({
	corsOrigin: config.corsOrigin,
	uploadsDir: path.resolve(process.cwd(), 'uploads'),
	health: createHealthCheck(pool, redis),
	routes: [
		['/auth', createAuthRouter({ repo: createPgUserRepo(pool), jwtSecret: config.jwtSecret })],
		['/auctions', createAuctionsRouter({ repo: createPgAuctionRepo(pool), live: createRedisLiveStore(redis) })],
	],
});

const server = app.listen(config.port, () => {
	console.log(`API listening on http://localhost:${config.port}`);
});

async function shutdown(): Promise<void> {
	server.close();
	await Promise.allSettled([pool.end(), redis.quit()]);
	process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
