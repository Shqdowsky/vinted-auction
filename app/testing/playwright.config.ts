import path from 'node:path';
import { defineConfig } from '@playwright/test';
import { readBackendEnv, TEST_API_PORT, TEST_API_URL, TEST_WEB_PORT, TEST_WEB_URL, BACKEND_DIR, FRONTEND_DIR } from './helpers/env';

// T1.3 UI tests. A dedicated test stack is started: backend on 4100 (*_TEST database), frontend on 5174
// pointed at it, so UI tests never create users in the real database. Run only when the CEO asks for browser checks.
const isWin = process.platform === 'win32';
const env = readBackendEnv();

export default defineConfig({
	testDir: './tests/ui',
	timeout: 30_000,
	workers: 1,
	retries: 0,
	reporter: [['list']],
	outputDir: path.resolve('../../status/logs/playwright'),
	use: { baseURL: TEST_WEB_URL, headless: true, screenshot: 'only-on-failure', trace: 'retain-on-failure' },
	webServer: [
		{
			command: `${isWin ? 'npx.cmd' : 'npx'} tsx src/server.ts`,
			cwd: BACKEND_DIR,
			url: `${TEST_API_URL}/health`,
			reuseExistingServer: false,
			timeout: 60_000,
			env: {
				...env,
				NODE_ENV: 'test',
				PORT: String(TEST_API_PORT),
				CORS_ORIGIN: TEST_WEB_URL,
			},
		},
		{
			command: `${isWin ? 'npx.cmd' : 'npx'} vite --port ${TEST_WEB_PORT} --strictPort`,
			cwd: FRONTEND_DIR,
			url: TEST_WEB_URL,
			reuseExistingServer: false,
			timeout: 60_000,
			env: { VITE_API_URL: TEST_API_URL },
		},
	],
});
