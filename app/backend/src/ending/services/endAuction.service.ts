import type { NotificationPusher } from '../../notifications/types';
import type { AuctionEnder, EndClock, EndingEvents, EndingStore, LiveHashes } from '../types';

/**
 * An auction is closed this long after `endsAt` (CEO decision 1). A bid accepted by Lua just before the end is still
 * being written to Postgres; the pause lets that insert (and its one retry) finish before the winner is picked.
 * A bid that still has not been saved by then is refused by the bid store, so it can never win.
 */
export const END_GRACE_MS = 2000;

export interface AuctionEnderDeps {
	store: Pick<EndingStore, 'close' | 'findActiveEndsAt'>;
	clock: EndClock;
	hashes: Pick<LiveHashes, 'remove'>;
	events: EndingEvents;
	notifier: NotificationPusher;
}

export function createAuctionEnder({ store, clock, hashes, events, notifier }: AuctionEnderDeps): AuctionEnder {
	/** After the commit nothing may fail the job: a retry would find the auction closed and send nothing at all. */
	async function attempt(what: string, step: () => unknown): Promise<void> {
		try {
			await step();
		} catch (err) {
			console.error(`auction end: ${what} failed:`, err);
		}
	}

	return {
		async end(auctionId) {
			// The job is scheduled for the original end only (CEO decision 2): extensions are noticed here, by asking the
			// hash that Lua updates. Past `ends_at` Lua refuses every bid, so the value can no longer grow afterwards.
			const { nowMs, endsAtMs } = await clock.read(auctionId);
			const endsAt = endsAtMs ?? (await store.findActiveEndsAt(auctionId))?.getTime();
			if (endsAt !== undefined && nowMs < endsAt + END_GRACE_MS) {
				return { kind: 'early', waitMs: endsAt + END_GRACE_MS - nowMs };
			}

			// A failure here propagates: nothing was committed, so BullMQ's retry starts from a clean state.
			const closed = await store.close(auctionId);
			// Also when there was nothing to close: a leftover hash of a finished auction must not stay.
			await attempt(`deleting the hash of auction ${auctionId}`, () => hashes.remove(auctionId));
			if (!closed) return { kind: 'noop' };

			await attempt(`emitting auction:ended for auction ${auctionId}`, () => events.auctionEnded(auctionId, closed.result));
			for (const row of closed.notifications) {
				await attempt(`notification:new for user ${row.userId}`, () => notifier.push(row));
			}
			return { kind: 'closed' };
		},
	};
}
