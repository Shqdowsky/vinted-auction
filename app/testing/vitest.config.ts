import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		include: ['tests/**/*.test.ts'],
		// One shared test database: files run one after another (T1.1 seeds, T1.2 registers users).
		fileParallelism: false,
		testTimeout: 60_000,
		hookTimeout: 90_000,
	},
});
