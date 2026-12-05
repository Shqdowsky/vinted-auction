import { describe, expect, it, vi } from 'vitest';
import { createAuction } from './createAuction.service';
import type { CreateAuctionInput } from './createAuction.service';
import { FakeCreateStack } from '../tests/fakes';
import { UserNotFoundError } from '../../errors';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const ENDS = new Date('2026-12-01T13:00:00.000Z'); // exactly one hour after NOW

function input(): CreateAuctionInput {
	return {
		sellerId: 7,
		fields: {
			title: 'Red jacket',
			description: 'Nice',
			category: 'women',
			startPrice: 500,
			minIncrement: 50,
			endsAt: ENDS,
		},
		images: [
			{ data: Buffer.from('one'), ext: 'png' },
			{ data: Buffer.from('two'), ext: 'jpg' },
		],
	};
}

function setup() {
	const stack = new FakeCreateStack();
	const deps = { writer: stack, live: stack, jobs: stack, files: stack, now: () => NOW };
	return { stack, run: () => createAuction(deps, input()) };
}

describe('createAuction: normal create', () => {
	it('leaves one row, its images in upload order, one hash, one delayed job and the files', async () => {
		const { stack, run } = setup();
		const { row, live } = await run();

		expect(stack.rows).toHaveLength(1);
		expect(stack.committed).toBe(true);
		expect(stack.images.map((i) => i.position)).toEqual([0, 1]);
		expect(stack.images[0]!.url).toMatch(/^\/uploads\/[0-9a-f]{32}\.png$/);
		expect(stack.images[1]!.url).toMatch(/^\/uploads\/[0-9a-f]{32}\.jpg$/);
		expect([...stack.files.keys()]).toEqual(stack.images.map((i) => i.url.replace('/uploads/', '')));

		expect(stack.hashes.get(row.id)).toEqual({
			current_price: '500',
			leader_id: '',
			bid_count: '0',
			ends_at: String(ENDS.getTime()),
			status: 'active',
			seller_id: '7',
			start_price: '500',
			min_increment: '50',
		});
		expect(stack.jobs.get(row.id)).toBe(ENDS.getTime() - NOW.getTime());
		expect(live).toEqual({ currentPrice: 500, bidCount: 0, endsAt: ENDS, status: 'active', leaderId: null });
		expect(row.currentPrice).toBe(500);
		expect(row.status).toBe('active');
	});

	it('uses random server-generated names: every stored name is unique across requests', async () => {
		const a = setup();
		const b = setup();
		await a.run();
		await b.run();
		const names = [...a.stack.files.keys(), ...b.stack.files.keys()];
		expect(new Set(names).size).toBe(4);
	});
});

describe('createAuction: seller no longer exists', () => {
	it('rethrows UserNotFoundError (the app answers 401, not 500) and still leaves nothing behind', async () => {
		const { stack, run } = setup();
		stack.failAt = 'insertAuction';
		stack.failError = new UserNotFoundError();
		const err = await run().catch((e: unknown) => e);
		expect(err).toBeInstanceOf(UserNotFoundError);
		expect(stack.calls).toContain('rollback');
		expect(stack.rows).toHaveLength(0);
		expect(stack.files.size).toBe(0);
	});
});

describe('createAuction: rollback', () => {
	const steps = ['insertAuction', 'insertImages', 'saveFile', 'redis', 'job', 'readBack', 'commit'] as const;

	it.each(steps)('a failure at %s leaves no row, no hash, no job and no file', async (step) => {
		const { stack, run } = setup();
		stack.failAt = step;
		await expect(run()).rejects.toThrow(`forced failure at ${step}`);
		expect(stack.rows).toHaveLength(0);
		expect(stack.images).toHaveLength(0);
		expect(stack.hashes.size).toBe(0);
		expect(stack.jobs.size).toBe(0);
		expect(stack.files.size).toBe(0);
		expect(stack.committed).toBe(false);
	});

	it('a failure to open the transaction creates nothing and cleans nothing it never made', async () => {
		const { stack, run } = setup();
		stack.failAt = 'begin';
		await expect(run()).rejects.toThrow('forced failure at begin');
		expect(stack.calls).toEqual(['begin', 'removeFiles']);
		expect(stack.files.size).toBe(0);
	});

	it('cleans up in order: rollback, delete hash, remove job, delete files', async () => {
		const { stack, run } = setup();
		stack.failAt = 'commit';
		await expect(run()).rejects.toThrow();
		const cleanup = stack.calls.filter((c) => ['rollback', 'removeHash', 'removeJob', 'removeFiles'].includes(c));
		expect(cleanup).toEqual(['rollback', 'removeHash', 'removeJob', 'removeFiles']);
	});

	it.each(['rollback', 'removeHash', 'removeJob', 'removeFiles'] as const)(
		'still runs every cleanup step when %s itself fails, logs it and rethrows the original error',
		async (broken) => {
			const { stack, run } = setup();
			const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
			stack.failAt = 'commit';
			stack.failCleanup = broken;
			await expect(run()).rejects.toThrow('forced failure at commit');
			for (const step of ['rollback', 'removeHash', 'removeJob', 'removeFiles']) {
				expect(stack.calls).toContain(step);
			}
			expect(log).toHaveBeenCalled();
			log.mockRestore();
		},
	);

	it('the delay is never negative even if the clock passed endsAt while working', async () => {
		const stack = new FakeCreateStack();
		let t = NOW.getTime();
		const now = () => new Date((t += 2 * 3600_000)); // every call jumps two hours
		const { row } = await createAuction({ writer: stack, live: stack, jobs: stack, files: stack, now }, input());
		expect(stack.jobs.get(row.id)).toBe(0);
	});
});
