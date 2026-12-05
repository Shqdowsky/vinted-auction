import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { Queue } from 'bullmq';
import type { Redis } from 'ioredis';
import type { Pool } from 'pg';
import type { Category } from '@auction/shared';
import { endJobOptions } from '../redis/auctions/endJobs';
import { END_QUEUE, auctionKey } from '../redis/keys';
import { solidPng } from './png';
import { generateSeed } from './seedData';

export const SEED_PASSWORD = 'password123';

const CATEGORY_COLORS: Record<Category, [number, number, number]> = {
	women: [214, 120, 150],
	men: [70, 110, 170],
	designer: [40, 40, 40],
	kids: [240, 190, 70],
	home: [120, 170, 120],
	electronics: [90, 90, 110],
	books_media: [140, 90, 60],
	hobbies: [170, 110, 190],
	sports: [230, 120, 60],
};

// Only keys this app creates; never FLUSHDB, the Redis DB may hold other data.
const OWNED_PATTERNS = ['auction:*', 'ratelimit:bid:*', `bull:${END_QUEUE}:*`];

async function deleteByPattern(redis: Redis, pattern: string): Promise<void> {
	let cursor = '0';
	do {
		const [next, keys] = await redis.scan(cursor, 'MATCH', pattern, 'COUNT', 200);
		if (keys.length > 0) await redis.del(...keys);
		cursor = next;
	} while (cursor !== '0');
}

/** Wipes and re-creates the seed data in Postgres, Redis, BullMQ and the uploads folder. */
export async function seedDatabase(opts: {
	pool: Pool;
	redis: Redis;
	uploadsDir: string;
	now?: Date;
}): Promise<{ users: number; auctions: number; active: number }> {
	const { pool, redis, uploadsDir } = opts;
	const now = opts.now ?? new Date();
	const data = generateSeed(now);
	const passwordHash = await bcrypt.hash(SEED_PASSWORD, 10);

	for (const pattern of OWNED_PATTERNS) await deleteByPattern(redis, pattern);
	await mkdir(uploadsDir, { recursive: true });

	const queue = new Queue(END_QUEUE, { connection: redis });
	const client = await pool.connect();
	let active = 0;
	try {
		await client.query('BEGIN');
		await client.query(
			'TRUNCATE notifications, bids, auction_images, auctions, users RESTART IDENTITY CASCADE',
		);

		const userIds: number[] = [];
		for (const u of data.users) {
			const res = await client.query<{ id: number }>(
				'INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING id',
				[u.name, u.email, passwordHash],
			);
			userIds.push(res.rows[0]!.id);
		}

		const liveAuctions: Array<{ id: number; leaderId: number | null; bidCount: number; index: number }> = [];
		for (const [n, a] of data.auctions.entries()) {
			const res = await client.query<{ id: number }>(
				`INSERT INTO auctions (seller_id, title, description, category, start_price, min_increment,
					current_price, ends_at, status, winner_id, final_price, ended_at, created_at)
				 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
				[
					userIds[a.sellerIndex],
					a.title,
					a.description,
					a.category,
					a.startPrice,
					a.minIncrement,
					a.currentPrice,
					a.endsAt,
					a.status,
					a.winnerIndex === null ? null : userIds[a.winnerIndex],
					a.finalPrice,
					a.endedAt,
					a.createdAt,
				],
			);
			const auctionId = res.rows[0]!.id;

			for (let position = 0; position < a.imageCount; position++) {
				const file = `seed-${n + 1}-${position}.png`;
				await writeFile(path.join(uploadsDir, file), solidPng(320, 240, CATEGORY_COLORS[a.category]));
				await client.query('INSERT INTO auction_images (auction_id, position, url) VALUES ($1,$2,$3)', [
					auctionId,
					position,
					`/uploads/${file}`,
				]);
			}
			for (const b of a.bids) {
				await client.query('INSERT INTO bids (auction_id, user_id, amount, created_at) VALUES ($1,$2,$3,$4)', [
					auctionId,
					userIds[b.userIndex],
					b.amount,
					b.createdAt,
				]);
			}
			if (a.status === 'active') {
				const last = a.bids.at(-1);
				liveAuctions.push({
					id: auctionId,
					leaderId: last ? userIds[last.userIndex]! : null,
					bidCount: a.bids.length,
					index: n,
				});
			}
		}
		await client.query('COMMIT');

		// Redis and BullMQ only after Postgres committed, matching the runtime ordering guarantee.
		for (const live of liveAuctions) {
			const a = data.auctions[live.index]!;
			await redis.hset(auctionKey(live.id), {
				current_price: a.currentPrice,
				leader_id: live.leaderId ?? '', // empty string = no bids yet
				bid_count: live.bidCount,
				ends_at: a.endsAt.getTime(),
				status: 'active',
				seller_id: userIds[a.sellerIndex]!,
				start_price: a.startPrice,
				min_increment: a.minIncrement,
			});
			await queue.add('end-auction', { auctionId: live.id }, endJobOptions(live.id, Math.max(0, a.endsAt.getTime() - Date.now())));
			active++;
		}
		return { users: data.users.length, auctions: data.auctions.length, active };
	} catch (err) {
		await client.query('ROLLBACK').catch(() => undefined);
		throw err;
	} finally {
		client.release();
		await queue.close();
	}
}
