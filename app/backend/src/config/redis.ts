import { Redis } from 'ioredis';
import type { Config } from './env';

export function createRedis(config: Pick<Config, 'redisUrl'>): Redis {
	const redis = new Redis(config.redisUrl, {
		// BullMQ (later phases) requires this on its own connections; harmless for the shared client.
		maxRetriesPerRequest: null,
	});
	redis.on('error', (err) => {
		console.error('redis error:', err.message);
	});
	return redis;
}
