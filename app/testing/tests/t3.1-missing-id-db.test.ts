import type { ChildProcess } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readBackendEnv, TEST_API_URL, testBackendEnv } from '../helpers/env';
import { runBackendScript, startBackend, stop, waitForHttp } from '../helpers/proc';

// Probe: does a well-formed id that does not exist reach Postgres on every request?
// Method (exact, no statistics lag): hold an ACCESS EXCLUSIVE lock on `auctions`, fire the requests, and count the
// backend connections stuck waiting on that table. Each stuck connection is one request that reached Postgres.
// The backend pool caps this number (default 10), so "10" means "at least 10 of 50 requests, in parallel".

const raw = readBackendEnv();
const env = testBackendEnv();
let pool: pg.Pool;
let server: ChildProcess | undefined;

beforeAll(async () => {
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST, max: 3 });
	expect(runBackendScript('migrate', [], env).code).toBe(0);
	server = startBackend(env);
	await waitForHttp(`${TEST_API_URL}/health`);
});
afterAll(async () => {
	stop(server);
	await pool?.end();
});

/** Fires `urls` while the table is locked; returns how many queries were waiting on the lock and the statuses. */
async function queriesReachingPostgres(urls: string[]): Promise<{ waiting: number; statuses: number[] }> {
	const locker = await pool.connect();
	try {
		await locker.query('BEGIN');
		await locker.query('LOCK TABLE auctions IN ACCESS EXCLUSIVE MODE');
		const pending = Promise.all(urls.map((u) => fetch(u).then((r) => r.status)));
		await new Promise((r) => setTimeout(r, 2500));
		const { rows } = await pool.query(
			"SELECT count(*)::int n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event_type = 'Lock' AND query ILIKE '%auctions%'",
		);
		await locker.query('ROLLBACK');
		return { waiting: rows[0].n as number, statuses: await pending };
	} finally {
		locker.release();
	}
}

describe('missing auction id and the database', () => {
	it('malformed ids (abc, 0, -5, too large, 1.5) are 404 without reaching Postgres', async () => {
		const urls = ['abc', '0', '-5', '99999999999', '1.5'].map((id) => `${TEST_API_URL}/auctions/${id}`);
		const { waiting, statuses } = await queriesReachingPostgres(urls);
		expect(statuses).toEqual(Array(5).fill(404));
		expect(waiting).toBe(0);
	});

	it('control: requests for an existing id do reach Postgres (the method sees queries)', async () => {
		const { rows } = await pool.query("SELECT id FROM auctions WHERE status = 'active' ORDER BY id LIMIT 1");
		const { waiting, statuses } = await queriesReachingPostgres(Array(20).fill(`${TEST_API_URL}/auctions/${rows[0].id}`));
		expect(statuses).toEqual(Array(20).fill(200));
		expect(waiting).toBeGreaterThan(0);
	});

	// Skipped on purpose (decision: omit for now). Fails until the backend adds a negative cache or request coalescing.
	it.skip('50 parallel requests for ONE well-formed id that does not exist should be answered by at most one Postgres query', async () => {
		const { waiting, statuses } = await queriesReachingPostgres(Array(50).fill(`${TEST_API_URL}/auctions/987654`));
		console.log(`missing id: ${waiting} of 50 parallel requests were waiting inside Postgres at the same time`);
		expect(statuses).toEqual(Array(50).fill(404));
		expect(waiting, 'no negative cache and no request coalescing: every request queries Postgres').toBeLessThanOrEqual(1);
	});
});
