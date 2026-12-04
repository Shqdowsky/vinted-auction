import type { JobsOptions, Queue } from 'bullmq';
import type { EndJobs } from '../../ending/types';
import { endJobId } from '../keys';

/** Every end job is added with these options, whoever adds it (creation, reconciliation, seed). */
export function endJobOptions(auctionId: number, delayMs: number): JobsOptions {
	return {
		jobId: endJobId(auctionId),
		delay: delayMs,
		// A run that fails (Postgres or Redis briefly away) is retried after 1, 2, 4 ... 64 s, about two minutes in all.
		// A job that still fails stays in the failed set, where startup reconciliation replaces it.
		attempts: 8,
		backoff: { type: 'exponential', delay: 1000 },
		removeOnComplete: true,
	};
}

/** BullMQ (Redis-backed) implementation of the end-job ports (creation and reconciliation). */
export function createBullEndJobs(queue: Queue): EndJobs {
	return {
		async schedule(auctionId, delayMs) {
			await queue.add('end-auction', { auctionId }, endJobOptions(auctionId, delayMs));
		},
		async removeJob(auctionId) {
			await queue.remove(endJobId(auctionId));
		},
		async state(auctionId) {
			const state = await queue.getJobState(endJobId(auctionId));
			if (state === 'unknown') return 'missing';
			return state === 'failed' || state === 'completed' ? 'dead' : 'alive';
		},
	};
}
