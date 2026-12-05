import 'dotenv/config';
import { loadConfig } from './env';
import type { Config } from './env';

export type { Config };

let cached: Config | undefined;

/** Lazy so that importing this module (e.g. in tests) never throws on a missing .env. */
export function getConfig(): Config {
	cached ??= loadConfig(process.env);
	return cached;
}
