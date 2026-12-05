import { BID_RATE_LIMIT } from '@auction/shared';
import { z } from 'zod';

export interface Config {
	port: number;
	corsOrigin: string;
	databaseUrl: string;
	redisUrl: string;
	jwtSecret: string;
	minAuctionSeconds: number;
	bidRateLimit: number;
}

const required = z.string().min(1);

const baseSchema = z.object({
	NODE_ENV: z.string().optional(),
	PORT: z.coerce.number().int().min(1).max(65535).default(4000),
	CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
	DATABASE_URL: required,
	REDIS_URL: required,
	JWT_SECRET: required,
	// api.md: dev-only knobs so the tester can create short auctions / hit the limit quickly.
	MIN_AUCTION_SECONDS: z.coerce.number().int().min(1).default(300),
	BID_RATE_LIMIT: z.coerce.number().int().min(1).default(BID_RATE_LIMIT),
	DATABASE_URL_TEST: z.string().optional(),
	REDIS_URL_TEST: z.string().optional(),
});

/**
 * Reads only the documented variables and fails fast with one message listing every problem.
 * Under NODE_ENV=test the *_TEST urls replace the normal ones, so tests and seed runs can
 * never touch the real database or Redis DB index.
 */
export function loadConfig(env: Record<string, string | undefined>): Config {
	const isTest = env.NODE_ENV === 'test';
	const schema = isTest
		? baseSchema.extend({ DATABASE_URL_TEST: required, REDIS_URL_TEST: required })
		: baseSchema;
	const parsed = schema.safeParse(env);
	if (!parsed.success) {
		const problems = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
		throw new Error(`Invalid environment configuration (see .env.example):\n- ${problems.join('\n- ')}`);
	}
	const e = parsed.data;
	return {
		port: e.PORT,
		corsOrigin: e.CORS_ORIGIN,
		databaseUrl: isTest ? e.DATABASE_URL_TEST! : e.DATABASE_URL,
		redisUrl: isTest ? e.REDIS_URL_TEST! : e.REDIS_URL,
		jwtSecret: e.JWT_SECRET,
		minAuctionSeconds: e.MIN_AUCTION_SECONDS,
		bidRateLimit: e.BID_RATE_LIMIT,
	};
}
