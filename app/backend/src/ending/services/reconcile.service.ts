import type { ActiveAuction, EndingStore, EndJobs, LiveHashes } from '../types';

export interface ReconciliationDeps {
	store: Pick<EndingStore, 'listActive' | 'findClosedIds'>;
	hashes: LiveHashes;
	jobs: EndJobs;
	now: () => Date;
}

export interface Reconciliation {
	/** Repairs Redis and BullMQ from Postgres. Never rejects: every failure is logged. */
	run(): Promise<void>;
}

/** The hash of api.md section 8, all values as strings. */
function hashFields(a: ActiveAuction): Record<string, string> {
	return {
		current_price: String(a.currentPrice),
		leader_id: a.leaderId === null ? '' : String(a.leaderId),
		bid_count: String(a.bidCount),
		ends_at: String(a.endsAt.getTime()),
		status: 'active',
		seller_id: String(a.sellerId),
		start_price: String(a.startPrice),
		min_increment: String(a.minIncrement),
	};
}

export function createReconciliation({ store, hashes, jobs, now }: ReconciliationDeps): Reconciliation {
	async function attempt(what: string, step: () => Promise<void>): Promise<void> {
		try {
			await step();
		} catch (err) {
			console.error(`reconciliation: ${what} failed:`, err);
		}
	}

	async function repair(auction: ActiveAuction): Promise<void> {
		// Create-if-absent in one Redis step: an existing hash may hold a bid that Postgres does not have yet.
		await hashes.createIfAbsent(auction.id, hashFields(auction));
		const state = await jobs.state(auction.id);
		if (state === 'alive') return;
		// A dead job still occupies its id; BullMQ would silently ignore a new one with the same id.
		if (state === 'dead') await jobs.removeJob(auction.id);
		// Overdue auctions get delay 0. If the hash holds a later (extended) end, the worker postpones the job itself.
		await jobs.schedule(auction.id, Math.max(0, auction.endsAt.getTime() - now().getTime()));
	}

	return {
		async run() {
			await attempt('repairing active auctions', async () => {
				for (const auction of await store.listActive()) {
					await attempt(`auction ${auction.id}`, () => repair(auction));
				}
			});
			await attempt('removing hashes of closed auctions', async () => {
				// Only rows that exist and are closed: a hash without a row can belong to a create that has not committed yet.
				for (const id of await store.findClosedIds(await hashes.listIds())) {
					await attempt(`removing the hash of auction ${id}`, () => hashes.remove(id));
				}
			});
		},
	};
}
