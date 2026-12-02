import type { Queue } from 'bullmq';
import type { EndJobScheduler } from '../../auctions/types';
import { endJobId } from '../keys';

/** BullMQ (Redis-backed) implementation of the end-job port. */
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
