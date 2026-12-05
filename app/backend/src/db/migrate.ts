import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

// Structural types so tests can pass a fake instead of a real pg Pool.
interface MigrationClient {
	query(text: string, params?: unknown[]): Promise<{ rows: Array<{ name: string }> | unknown[] }>;
	release(): void;
}
export interface MigrationPool {
	connect(): Promise<MigrationClient>;
}

// Arbitrary constant: all migration runners contend for the same advisory lock.
const LOCK_ID = 727_401;

/**
 * Applies every `*.sql` file in `dir` that is not yet recorded in `schema_migrations`, in name order.
 * Each file runs in its own transaction together with its bookkeeping row, so a failure leaves no
 * half-applied migration. Returns the names applied by this run.
 */
export async function runMigrations(pool: MigrationPool, dir: string): Promise<string[]> {
	const client = await pool.connect();
	const applied: string[] = [];
	try {
		// Session-level lock: two processes starting at once must not both apply the same file.
		await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
		await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
			name       text PRIMARY KEY,
			applied_at timestamptz NOT NULL DEFAULT now()
		)`);
		const done = await client.query('SELECT name FROM schema_migrations');
		const already = new Set((done.rows as Array<{ name: string }>).map((r) => r.name));

		const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
		for (const file of files) {
			if (already.has(file)) continue;
			const sql = await readFile(path.join(dir, file), 'utf8');
			await client.query('BEGIN');
			try {
				await client.query(sql);
				await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
				await client.query('COMMIT');
			} catch (err) {
				await client.query('ROLLBACK');
				throw err;
			}
			applied.push(file);
		}
		return applied;
	} finally {
		// Best effort: the lock is also released automatically when the session ends.
		await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => undefined);
		client.release();
	}
}
