// Shared by the bid and live integration tests: they run only against DATABASE_URL_TEST / REDIS_URL_TEST.
import 'dotenv/config';
import { createRedis } from '../../config/redis';
import { loadConfig } from '../../config/env';
import type { Config } from '../../config/env';

/** The test configuration, or undefined (with a warning) when the test variables are not set. */
export function loadTestConfig(label: string): Config | undefined {
	try {
		return loadConfig({ ...process.env, NODE_ENV: 'test' });
	} catch (err) {
		console.warn(`SKIPPING ${label}: test env not configured (${(err as Error).message})`);
		return undefined;
	}
}

/** A short, bounded probe so an absent Redis skips the suite instead of hanging it. */
export async function redisReachable(config: Pick<Config, 'redisUrl'>): Promise<boolean> {
	const probe = createRedis(config);
	try {
		return await Promise.race([
			probe.ping().then(() => true),
			new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500)),
		]);
	} catch {
		return false;
	} finally {
		probe.disconnect();
	}
}
