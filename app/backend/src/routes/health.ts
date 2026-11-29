import { Router } from 'express';

export interface HealthStatus {
	postgres: boolean;
	redis: boolean;
}
export type HealthCheck = () => Promise<HealthStatus>;

/** GET /health: dev-only, not part of the contract. Used by the tester's smoke test. */
export function createHealthRouter(check: HealthCheck): Router {
	const router = Router();
	router.get('/health', async (_req, res) => {
		let status: HealthStatus = { postgres: false, redis: false };
		try {
			status = await check();
		} catch {
			// A throwing check means the dependencies are unreachable; report it as down.
		}
		const ok = status.postgres && status.redis;
		res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'error', ...status });
	});
	return router;
}
