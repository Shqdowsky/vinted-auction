import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const TESTING_DIR = path.resolve(here, '..');
export const BACKEND_DIR = path.resolve(TESTING_DIR, '../backend');
export const FRONTEND_DIR = path.resolve(TESTING_DIR, '../frontend');
export const SHARED_DIR = path.resolve(TESTING_DIR, '../shared');
export const API_MD = path.resolve(TESTING_DIR, '../../dev.docs/api.md');

/** Ports for the isolated test stack. They differ from the dev ports (4000/5173) so tests never touch real data. */
export const TEST_API_PORT = 4100;
export const TEST_WEB_PORT = 5174;
export const TEST_API_URL = `http://localhost:${TEST_API_PORT}`;
export const TEST_WEB_URL = `http://localhost:${TEST_WEB_PORT}`;

/** Reads app/backend/.env (the CEO provides it). Values are never printed. */
export function readBackendEnv(): Record<string, string> {
	const out: Record<string, string> = {};
	const text = readFileSync(path.join(BACKEND_DIR, '.env'), 'utf8');
	for (const line of text.split(/\r?\n/)) {
		const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
		if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
	}
	return out;
}

/** Environment for any backend process: NODE_ENV=test makes the backend use DATABASE_URL_TEST / REDIS_URL_TEST. */
export function testBackendEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
	const env = readBackendEnv();
	if (!env.DATABASE_URL_TEST || !env.REDIS_URL_TEST) {
		throw new Error('DATABASE_URL_TEST and REDIS_URL_TEST must be set in app/backend/.env');
	}
	return {
		...process.env,
		...env,
		NODE_ENV: 'test',
		PORT: String(TEST_API_PORT),
		CORS_ORIGIN: TEST_WEB_URL,
		...extra,
	};
}
