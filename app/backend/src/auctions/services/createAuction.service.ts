import { randomBytes } from 'node:crypto';
import type { Category } from '@auction/shared';
import type { AuctionWriter, DetailRow, EndJobScheduler, FileStore, LiveAuction, LiveWriter } from '../types';

export interface CreateAuctionInput {
	sellerId: number;
	fields: {
		title: string;
		description: string;
		category: Category;
		startPrice: number;
		minIncrement: number;
		endsAt: Date;
	};
	/** Already validated; `ext` comes from the file's magic number. Order = position (0 is the cover). */
	images: Array<{ data: Buffer; ext: string }>;
}

export interface CreateAuctionDeps {
	writer: AuctionWriter;
	live: LiveWriter;
	jobs: EndJobScheduler;
	files: FileStore;
	now: () => Date;
}

/** Runs one cleanup step; a failure is logged, never thrown, so the remaining steps still run. */
async function attempt(what: string, fn: () => Promise<unknown>): Promise<void> {
	try {
		await fn();
	} catch (err) {
		console.error(`create-auction cleanup failed (${what}):`, err);
	}
}

/**
 * Creates an auction across Postgres, Redis and BullMQ so that either everything exists or nothing does.
 *
 * Postgres is the only one with real transactions, so it goes first and stays open: the Redis hash and the
 * delayed job are written while the transaction is still uncommitted, and COMMIT is the very last step.
 * Any failure before the commit is then undone by one rollback plus three explicit deletes. Nothing that can
 * fail runs after the commit, which is why the 201 body is also read back before it.
 *
 * The delayed job cannot fire against an uncommitted row: its delay is at least MIN_AUCTION_SECONDS.
 */
export async function createAuction(
	deps: CreateAuctionDeps,
	input: CreateAuctionInput,
): Promise<{ row: DetailRow; live: LiveAuction }> {
	const { writer, live: liveWriter, jobs, files, now } = deps;
	const { fields } = input;

	// Random, server-generated names: the client's file name never reaches the disk or the database.
	const stored = input.images.map((img) => ({ ...img, name: `${randomBytes(16).toString('hex')}.${img.ext}` }));

	let tx: Awaited<ReturnType<AuctionWriter['begin']>> | undefined;
	let id: number | undefined;
	try {
		tx = await writer.begin();
		id = await tx.insertAuction({ sellerId: input.sellerId, ...fields });
		await tx.insertImages(
			id,
			stored.map((s, position) => ({ url: `/uploads/${s.name}`, position })),
		);
		// Sequential on purpose: a failed save must not leave a sibling write running after cleanup.
		for (const s of stored) await files.save(s.name, s.data);
		await liveWriter.create(id, {
			current_price: String(fields.startPrice),
			leader_id: '', // empty string = no bids yet, same as the seed
			bid_count: '0',
			ends_at: String(fields.endsAt.getTime()),
			status: 'active',
			seller_id: String(input.sellerId),
			start_price: String(fields.startPrice),
			min_increment: String(fields.minIncrement),
		});
		await jobs.schedule(id, Math.max(0, fields.endsAt.getTime() - now().getTime()));
		const row = await tx.findDetail(id);
		if (!row) throw new Error(`auction ${id} not readable inside its own transaction`);
		await tx.commit();
		const live: LiveAuction = {
			currentPrice: fields.startPrice,
			bidCount: 0,
			endsAt: fields.endsAt,
			status: 'active',
			leaderId: null,
		};
		return { row, live };
	} catch (err) {
		// Each step runs even if the one before it failed (deleting an absent key or job is harmless).
		if (tx) await attempt('rollback', () => tx!.rollback());
		if (id !== undefined) {
			const auctionId = id;
			await attempt('delete redis hash', () => liveWriter.removeHash(auctionId));
			await attempt('remove end job', () => jobs.removeJob(auctionId));
		}
		await attempt('delete files', () => files.removeFiles(stored.map((s) => s.name)));
		// UserNotFoundError passes through untouched: the app's error handler answers it with 401, after the cleanup above.
		throw err;
	}
}
