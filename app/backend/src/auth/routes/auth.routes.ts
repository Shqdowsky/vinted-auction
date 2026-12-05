import { Router } from 'express';
import { createAuthController } from '../controllers/auth.controller';
import { createAuthService } from '../services/auth.service';
import type { AuthServiceDeps } from '../services/auth.service';
import { requireAuth } from '../middleware';

export type AuthDeps = AuthServiceDeps;

export function createAuthRouter(deps: AuthDeps): Router {
	const router = Router();
	const controller = createAuthController(createAuthService(deps));

	router.post('/register', controller.register);
	router.post('/login', controller.login);
	router.get('/me', requireAuth(deps.jwtSecret), controller.me);

	return router;
}
