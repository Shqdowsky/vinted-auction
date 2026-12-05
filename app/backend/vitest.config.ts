import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		// Several integration suites share one test Postgres and one test Redis index and count rows or keys,
		// so test files must not run at the same time. Tests inside a file still run in order as usual.
		fileParallelism: false,
	},
});
