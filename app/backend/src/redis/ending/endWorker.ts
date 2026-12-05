import { DelayedError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import type { AuctionEnder } from '../../ending/types';
import { END_QUEUE } from '../keys';

export interface EndWorker {
	/** Starts consuming. Created paused so that startup reconciliation can finish first. */
	start(): void;
	/** Waits for running jobs. Does not close the connection that was passed in. */
	close(): Promise<void>;
}

export interface EndWorkerDeps {
	/** Its own connection with `maxRetriesPerRequest: null`: the worker blocks on it waiting for jobs. */
	connection: Redis;
	ender: AuctionEnder;
	/** Tests use their own queue so no other process takes their jobs. */
	queueName?: string;
}

export function createEndWorker({ connection, ender, queueName = END_QUEUE }: EndWorkerDeps): EndWorker {
	const worker = new Worker<{ auctionId: number }>(
		queueName,
		async (job, token) => {
			const result = await ender.end(job.data.auctionId);
			if (result.kind !== 'early') return;
			// The same job (same id) goes back to the delayed set (CEO decision 2). `waitMs` was measured on the Redis
			// clock; BullMQ wants an absolute time on this process's clock, so only the duration is carried over.
			await job.moveToDelayed(Date.now() + result.waitMs, token);
			// Tells BullMQ the job was moved on purpose: not completed, not failed, no attempt used up.
			throw new DelayedError();
		},
		// Closing is a short transaction; a few in parallel keep many simultaneous endings from queueing up.
		{ connection, autorun: false, concurrency: 5 },
	);
	// Without these listeners a connection problem would be an unhandled 'error' event and stop the process.
	worker.on('error', (err) => console.error('end worker error:', err.message));
	worker.on('failed', (job, err) => console.error(`end job ${job?.id} failed (attempt ${job?.attemptsMade}):`, err.message));

	return {
		start() {
			worker.run().catch((err) => console.error('end worker stopped:', err));
		},
		close: () => worker.close(),
	};
}
