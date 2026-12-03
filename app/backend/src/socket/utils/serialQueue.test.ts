import { describe, expect, it } from 'vitest';
import { createSerialQueue } from './serialQueue';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('createSerialQueue', () => {
	it('runs the jobs of one key strictly one after the other, in the order they were added', async () => {
		const run = createSerialQueue<object>();
		const key = {};
		const log: string[] = [];
		const job = (name: string, ms: number) => async () => {
			log.push(`start ${name}`);
			await tick(ms);
			log.push(`end ${name}`);
		};
		await Promise.all([run(key, job('a', 30)), run(key, job('b', 1)), run(key, job('c', 10))]);
		expect(log).toEqual(['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
	});

	it('does not make different keys wait for each other', async () => {
		const run = createSerialQueue<object>();
		const log: string[] = [];
		const slow = run({}, async () => {
			await tick(40);
			log.push('slow');
		});
		await run({}, async () => {
			log.push('fast');
		});
		await slow;
		expect(log).toEqual(['fast', 'slow']);
	});

	it('a failing job rejects for its own caller but does not block the next job of that key', async () => {
		const run = createSerialQueue<object>();
		const key = {};
		const failed = run(key, async () => {
			throw new Error('boom');
		});
		const after = run(key, async () => 'fine');
		await expect(failed).rejects.toThrow('boom');
		await expect(after).resolves.toBe('fine');
	});
});
