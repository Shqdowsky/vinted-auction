// Runs the real migration files against DATABASE_URL_TEST, each case inside its own throwaway schema, so an
// "empty database" and a "database at 001 with data" can be tested without touching the existing tables.
import 'dotenv/config';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CATEGORIES } from '@auction/shared';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../config/env';
import type { Config } from '../../config/env';
import { runMigrations } from '../migrate';

let config: Config | undefined;
try {
	config = loadConfig({ ...process.env, NODE_ENV: 'test' });
} catch (err) {
	console.warn(`SKIPPING migration integration tests: test env not configured (${(err as Error).message})`);
}

const MIGRATIONS = path.resolve(process.cwd(), 'migrations');
const FIRST = '001_initial_schema.sql';
const SECOND = '002_add_categories.sql';

describe.skipIf(!config)('migrations against the real test database', () => {
	let admin!: pg.Pool;
	let pool!: pg.Pool;
	let onlyFirst = '';
	let schema = '';
	let run = 0;

	beforeAll(async () => {
		admin = new pg.Pool({ connectionString: config!.databaseUrl });
		onlyFirst = await mkdtemp(path.join(os.tmpdir(), 'auction-migrate-it-'));
		await copyFile(path.join(MIGRATIONS, FIRST), path.join(onlyFirst, FIRST));
	});

	afterAll(async () => {
		await admin.end();
		await rm(onlyFirst, { recursive: true, force: true });
	});

	beforeEach(async () => {
		schema = `migrate_it_${process.pid}_${Date.now()}_${run++}`;
		await admin.query(`CREATE SCHEMA ${schema}`);
		// Every connection of this pool sees only the throwaway schema, so unqualified names stay inside it.
		pool = new pg.Pool({ connectionString: config!.databaseUrl, options: `-c search_path=${schema}` });
	});

	afterEach(async () => {
		await pool.end();
		await admin.query(`DROP SCHEMA ${schema} CASCADE`);
	});

	async function insertSeller(): Promise<number> {
		const res = await pool.query<{ id: number }>(
			`INSERT INTO users (name, email, password_hash) VALUES ('Migrate IT', 'migrate-it@example.test', 'x') RETURNING id`,
		);
		return res.rows[0]!.id;
	}

	const insertAuction = (sellerId: number, category: string) =>
		pool.query(
			`INSERT INTO auctions (seller_id, title, category, start_price, min_increment, current_price, ends_at)
			 VALUES ($1, $2, $3, 100, 50, 100, now() + interval '1 hour')`,
			[sellerId, `item ${category}`, category],
		);

	it('applies both files on an empty database, and a second run is a no-op', async () => {
		expect(await runMigrations(pool, MIGRATIONS)).toEqual([FIRST, SECOND]);
		expect(await runMigrations(pool, MIGRATIONS)).toEqual([]);
	});

	it('accepts exactly the shared categories afterwards', async () => {
		await runMigrations(pool, MIGRATIONS);
		const seller = await insertSeller();
		for (const category of CATEGORIES) await insertAuction(seller, category);
		await expect(insertAuction(seller, 'entertainment')).rejects.toMatchObject({
			constraint: 'auctions_category_check',
		});
	});

	it('upgrades a database at 001 without changing or losing a row', async () => {
		await runMigrations(pool, onlyFirst);
		const seller = await insertSeller();
		await insertAuction(seller, 'women');
		await insertAuction(seller, 'sports');
		await expect(insertAuction(seller, 'designer')).rejects.toMatchObject({ constraint: 'auctions_category_check' });
		const snapshot = async () => (await pool.query('SELECT * FROM auctions ORDER BY id')).rows;
		const before = await snapshot();

		expect(await runMigrations(pool, MIGRATIONS)).toEqual([SECOND]);

		expect(await snapshot()).toEqual(before);
		await insertAuction(seller, 'designer');
		await insertAuction(seller, 'books_media');
		expect(await runMigrations(pool, MIGRATIONS)).toEqual([]);
	});
});
