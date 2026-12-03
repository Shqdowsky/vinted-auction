/**
 * Runs the jobs of one key (here: one socket) strictly one after the other, in the order they arrive.
 * Without it, 60 joins sent at once would all read "49 rooms" before any of them joined, and the
 * 50-room limit would not hold. Different keys never wait for each other. A failing job rejects for its own
 * caller only; the next job of that key still runs. The WeakMap lets a disconnected socket be collected.
 */
export function createSerialQueue<K extends object>(): <T>(key: K, job: () => Promise<T>) => Promise<T> {
	const tails = new WeakMap<K, Promise<unknown>>();
	return (key, job) => {
		const result = (tails.get(key) ?? Promise.resolve()).then(job);
		tails.set(
			key,
			result.catch(() => undefined),
		);
		return result;
	};
}
