import type { ChildProcess } from 'node:child_process';
import { Redis } from 'ioredis';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIES } from '@auction/shared';
import { readBackendEnv, TEST_API_URL, testBackendEnv } from '../helpers/env';
import { runBackendScript, startBackend, stop, waitForHttp } from '../helpers/proc';

// T1.1 Smoke: server boots with local Postgres + Redis, /health ok, migrations apply twice, seed is repeatable.
// Everything runs against DATABASE_URL_TEST / REDIS_URL_TEST (NODE_ENV=test), never the real database.

const env = testBackendEnv();
const raw = readBackendEnv();
let pool: pg.Pool;
let redis: Redis;
let server: ChildProcess | undefined;
let serverLog = '';

const TABLES = ['auction_images', 'auctions', 'bids', 'notifications', 'users'];

beforeAll(() => {
	expect(raw.DATABASE_URL_TEST, 'DATABASE_URL_TEST must differ from DATABASE_URL').not.toBe(raw.DATABASE_URL);
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST });
	redis = new Redis(raw.REDIS_URL_TEST);
});

afterAll(async () => {
	stop(server);
	await pool?.end();
	redis?.disconnect();
});

describe('T1.1 migrations', () => {
	it('applies on the first run and again without error', () => {
		const first = runBackendScript('migrate', [], env);
		expect(first.code, first.out).toBe(0);
		const second = runBackendScript('migrate', [], env);
		expect(second.code, second.out).toBe(0);
		expect(second.out).toContain('up to date');
	});

	it('creates the 5 tables of the approved schema and the unique lower(email) index', async () => {
		const t = await pool.query<{ table_name: string }>(
			"SELECT table_name FROM information_schema.tables WHERE table_schema='public' AND table_name <> 'schema_migrations'",
		);
		expect(t.rows.map((r) => r.table_name).sort()).toEqual(TABLES);
		const idx = await pool.query("SELECT indexdef FROM pg_indexes WHERE indexname='users_email_lower_key'");
		expect(idx.rows[0]?.indexdef).toMatch(/UNIQUE/i);
	});
});

describe('T1.1 seed', () => {
	async function snapshot() {
		const one = async (sql: string) => Number((await pool.query<{ n: string }>(sql)).rows[0].n);
		const statuses = await pool.query<{ status: string; n: string }>('SELECT status, count(*) n FROM auctions GROUP BY status');
		const cats = await pool.query<{ category: string }>('SELECT DISTINCT category FROM auctions');
		const liveKeys = await redis.keys('auction:*');
		return {
			users: await one('SELECT count(*) n FROM users'),
			auctions: await one('SELECT count(*) n FROM auctions'),
			byStatus: Object.fromEntries(statuses.rows.map((r) => [r.status, Number(r.n)])),
			categories: cats.rows.map((r) => r.category).sort(),
			redisAuctions: liveKeys.length,
		};
	}

	it('targets the TEST database by default and is repeatable', async () => {
		const first = runBackendScript('seed', [], env);
		expect(first.code, first.out).toBe(0);
		expect(first.out).toContain('TEST');
		const a = await snapshot();
		const second = runBackendScript('seed', [], env);
		expect(second.code, second.out).toBe(0);
		const b = await snapshot();
		expect(b).toEqual(a);
		expect(b.users).toBe(10);
		expect(b.auctions).toBe(40);
		expect(b.byStatus).toEqual({ active: 25, ended: 10, unsold: 5 });
		expect(b.categories).toEqual([...CATEGORIES].sort());
		expect(b.redisAuctions).toBe(25);
	});

	it('leaves the main Redis index and main database untouched', async () => {
		const main = new Redis(raw.REDIS_URL);
		const mainPool = new pg.Pool({ connectionString: raw.DATABASE_URL });
		const mainState = async () => ({
			redis: (await main.keys('*')).sort(),
			users: await mainPool
				.query<{ n: string }>('SELECT count(*) n FROM users')
				.then((r) => r.rows[0].n)
				.catch(() => 'no users table'),
		});
		try {
			const before = await mainState();
			const run = runBackendScript('seed', [], env);
			expect(run.code, run.out).toBe(0);
			expect(await mainState()).toEqual(before);
		} finally {
			main.disconnect();
			await mainPool.end();
		}
	});
});

describe('T1.1 server boot', () => {
	beforeAll(async () => {
		server = startBackend(env);
		server.stdout?.on('data', (d: Buffer) => (serverLog += d.toString()));
		server.stderr?.on('data', (d: Buffer) => (serverLog += d.toString()));
		await waitForHttp(`${TEST_API_URL}/health`);
	});

	it('GET /health is 200 with postgres and redis up', async () => {
		const res = await fetch(`${TEST_API_URL}/health`);
		expect(res.status, serverLog).toBe(200);
		expect(await res.json()).toEqual({ status: 'ok', postgres: true, redis: true });
	});

	it('unknown route is 404 not_found in the contract error shape', async () => {
		const res = await fetch(`${TEST_API_URL}/nope`);
		expect(res.status).toBe(404);
		expect((await res.json()).error).toBe('not_found');
	});

	it('refuses to boot without required env and says what is missing', async () => {
		const { spawnSync } = await import('node:child_process');
		const { BACKEND_DIR } = await import('../helpers/env');
		const { localBin } = await import('../helpers/proc');
		const bad = { ...process.env, NODE_ENV: 'test', PORT: '4101' } as NodeJS.ProcessEnv;
		for (const k of ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'DATABASE_URL_TEST', 'REDIS_URL_TEST']) delete bad[k];
		// dotenv would refill from app/backend/.env, so run from a directory without one.
		const os = await import('node:os');
		const r = spawnSync(localBin('tsx'), [`${BACKEND_DIR}/src/server.ts`], {
			cwd: os.tmpdir(),
			env: bad,
			encoding: 'utf8',
			shell: process.platform === 'win32',
			timeout: 30_000,
		});
		expect(r.status).not.toBe(0);
		expect(`${r.stdout}${r.stderr}`).toMatch(/DATABASE_URL/);
	});
});
