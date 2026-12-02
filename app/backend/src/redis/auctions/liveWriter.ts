import type { Redis } from 'ioredis';
import type { LiveWriter } from '../../auctions/types';
import { auctionKey } from '../keys';

export function createRedisLiveWriter(redis: Redis): LiveWriter {
	return {
		async create(auctionId, fields) {
			// HSET with several fields is one atomic command: readers never see a half-written hash.
			await redis.hset(auctionKey(auctionId), fields);
		},
		async removeHash(auctionId) {
			await redis.del(auctionKey(auctionId));
		},
	};
}
