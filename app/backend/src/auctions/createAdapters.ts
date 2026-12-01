// Real Postgres / Redis / BullMQ / disk implementations of the create-auction ports (see types.ts).
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Pool, PoolClient } from 'pg';
import { auctionKey, endJobId } from '../db/jobs';
import { queryDetail } from './pgRepo';
import { rethrowUserFkViolation } from '../db/userFk';
import type { AuctionWriter, EndJobScheduler, FileStore, LiveWriter } from './types';

export function createPgAuctionWriter(pool: Pool): AuctionWriter {
	return {
		async begin() {
			const client: PoolClient = await pool.connect();
			let released = false;
			const release = (broken?: boolean) => {
				if (released) return;
				released = true;
				// `true` tells the pool to discard a connection whose state we can no longer trust.
				client.release(broken);
			};
			try {
				await client.query('BEGIN');
			} catch (err) {
				release(true);
				throw err;
			}
			return {
				async insertAuction(a) {
					try {
						const res = await client.query<{ id: number }>(
							// current_price starts at start_price; status takes its 'active' default.
							`INSERT INTO auctions (seller_id, title, description, category, start_price, min_increment, current_price, ends_at)
							VALUES ($1, $2, $3, $4, $5, $6, $5, $7)
							RETURNING id`,
							[a.sellerId, a.title, a.description, a.category, a.startPrice, a.minIncrement, a.endsAt],
						);
						return res.rows[0]!.id;
					} catch (err) {
						// Signed token, deleted user: the seller foreign key rejects the row (see db/userFk.ts).
						rethrowUserFkViolation(err);
					}
				},
				async insertImages(auctionId, images) {
					// One statement for all rows, however many images there are.
					await client.query(
						`INSERT INTO auction_images (auction_id, position, url)
						SELECT $1, p, u FROM unnest($2::smallint[], $3::text[]) AS t(p, u)`,
						[auctionId, images.map((i) => i.position), images.map((i) => i.url)],
					);
				},
				findDetail: (auctionId) => queryDetail(client, auctionId),
				async commit() {
					try {
						await client.query('COMMIT');
					} finally {
						release();
					}
				},
				async rollback() {
					if (released) return; // commit already gave the connection back
					try {
						await client.query('ROLLBACK');
						release();
					} catch (err) {
						release(true);
						throw err;
					}
				},
			};
		},
	};
}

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

export function createBullEndJobs(queue: Queue): EndJobScheduler {
	return {
		async schedule(auctionId, delayMs) {
			// Same name, id format and options as the seed, so the worker (later phase) sees one kind of job.
			await queue.add('end-auction', { auctionId }, { jobId: endJobId(auctionId), delay: delayMs, removeOnComplete: true });
		},
		async removeJob(auctionId) {
			await queue.remove(endJobId(auctionId));
		},
	};
}

export function createDiskFileStore(dir: string): FileStore {
	return {
		async save(name, data) {
			await mkdir(dir, { recursive: true });
			// 'wx' fails instead of overwriting, so a name collision can never replace someone else's image.
			await writeFile(path.join(dir, path.basename(name)), data, { flag: 'wx' });
		},
		async removeFiles(names) {
			const results = await Promise.allSettled(names.map((n) => rm(path.join(dir, path.basename(n)), { force: true })));
			const failed = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
			if (failed.length > 0) throw new Error(`could not delete ${failed.length} file(s): ${String(failed[0]!.reason)}`);
		},
	};
}
