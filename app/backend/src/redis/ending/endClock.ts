import type { Redis } from 'ioredis';
import type { EndClock } from '../../ending/types';
import { auctionKey } from '../keys';

export function createRedisEndClock(redis: Redis): EndClock {
	return {
		async read(auctionId) {
			// MULTI reads the clock and the hash at one point in time, in one round trip. The clock is Redis TIME,
			// the same one placeBid.lua decides with, so Node's clock never takes part.
			const results = await redis.multi().time().hget(auctionKey(auctionId), 'ends_at').exec();
			if (!results) throw new Error(`reading the end time of auction ${auctionId} was aborted`);
			const [timeError, time] = results[0]!;
			const [hashError, endsAt] = results[1]!;
			if (timeError ?? hashError) throw (timeError ?? hashError)!;
			const [seconds, micros] = time as [string, string];
			return {
				nowMs: Number(seconds) * 1000 + Math.floor(Number(micros) / 1000),
				// A missing or garbled value means "ask Postgres".
				endsAtMs: typeof endsAt === 'string' && /^\d+$/.test(endsAt) ? Number(endsAt) : null,
			};
		},
	};
}
