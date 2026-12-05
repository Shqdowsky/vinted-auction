import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Redis } from 'ioredis';
import type { LiveHashes } from '../../ending/types';
import { auctionKey } from '../keys';

const script = readFileSync(fileURLToPath(new URL('./scripts/createHashIfAbsent.lua', import.meta.url)), 'utf8');

/** The command ioredis adds with defineCommand. */
interface HashCommands {
	createAuctionHash(key: string, ...fieldsAndValues: string[]): Promise<number>;
}

export function createRedisLiveHashes(redis: Redis): LiveHashes {
	redis.defineCommand('createAuctionHash', { numberOfKeys: 1, lua: script });
	const cmd = redis as unknown as HashCommands;

	return {
		async createIfAbsent(auctionId, fields) {
			return (await cmd.createAuctionHash(auctionKey(auctionId), ...Object.entries(fields).flat())) === 1;
		},

		async listIds() {
			const ids = new Set<number>(); // SCAN may report a key twice
			let cursor = '0';
			do {
				// SCAN walks the keyspace in small steps; KEYS would block Redis (and every bid) while it runs.
				const [next, keys] = await redis.scan(cursor, 'MATCH', 'auction:*', 'COUNT', 200);
				for (const key of keys) {
					const match = /^auction:(\d+)$/.exec(key);
					if (match) ids.add(Number(match[1]));
				}
				cursor = next;
			} while (cursor !== '0');
			return [...ids];
		},

		async remove(auctionId) {
			await redis.del(auctionKey(auctionId));
		},
	};
}
