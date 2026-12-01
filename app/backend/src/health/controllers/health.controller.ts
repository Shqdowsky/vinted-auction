import type { RequestHandler } from 'express';
import type { HealthCheck, HealthStatus } from '../services/health.service';

/** GET /health: dev-only, not part of the contract. Used by the tester's smoke test. */
export function createHealthController(check: HealthCheck): { get: RequestHandler } {
	return {
		async get(_req, res) {
			let status: HealthStatus = { postgres: false, redis: false };
			try {
				status = await check();
			} catch {
				// A throwing check means the dependencies are unreachable; report it as down.
			}
			const ok = status.postgres && status.redis;
			res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'error', ...status });
		},
	};
}
