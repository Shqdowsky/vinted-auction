import { Router } from 'express';
import { createHealthController } from '../controllers/health.controller';
import type { HealthCheck } from '../services/health.service';

export function createHealthRouter(check: HealthCheck): Router {
	const router = Router();
	const controller = createHealthController(check);
	router.get('/health', controller.get);
	return router;
}
