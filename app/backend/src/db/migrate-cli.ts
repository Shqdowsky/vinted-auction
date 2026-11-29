import path from 'node:path';
import { getConfig } from '../config';
import { createPool } from '../config/pg';
import { runMigrations } from './migrate';

const pool = createPool(getConfig());
try {
	const applied = await runMigrations(pool, path.resolve(process.cwd(), 'migrations'));
	console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is up to date.');
} finally {
	await pool.end();
}
