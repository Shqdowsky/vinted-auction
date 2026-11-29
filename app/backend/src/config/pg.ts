import { Pool } from 'pg';
import type { Config } from './env';

export function createPool(config: Pick<Config, 'databaseUrl'>): Pool {
	const pool = new Pool({ connectionString: config.databaseUrl });
	// An idle client can error (e.g. server restart); without a listener Node would crash the process.
	pool.on('error', (err) => {
		console.error('pg pool idle client error:', err.message);
	});
	return pool;
}
