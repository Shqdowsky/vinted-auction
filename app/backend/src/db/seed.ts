import 'dotenv/config';
import path from 'node:path';
import { loadConfig } from '../config/env';
import { createPool } from '../config/pg';
import { createRedis } from '../config/redis';
import { seedDatabase, SEED_PASSWORD } from './seedRun';

// The seed WIPES its target. By default it targets the *_TEST database and Redis index so it can
// never destroy your working data; pass --main to deliberately seed DATABASE_URL / REDIS_URL.
const useMain = process.argv.includes('--main');
const config = loadConfig({ ...process.env, NODE_ENV: useMain ? undefined : 'test' });

const pool = createPool(config);
const redis = createRedis(config);
try {
	console.log(`Seeding ${useMain ? 'MAIN' : 'TEST'} database (wipes existing data)...`);
	const result = await seedDatabase({ pool, redis, uploadsDir: path.resolve(process.cwd(), 'uploads') });
	console.log(
		`Seeded ${result.users} users (password "${SEED_PASSWORD}"), ${result.auctions} auctions, ${result.active} live in Redis.`,
	);
} finally {
	await pool.end();
	await redis.quit();
}
