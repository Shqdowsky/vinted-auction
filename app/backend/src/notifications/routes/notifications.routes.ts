import { Router } from 'express';
import { requireAuth } from '../../auth/middleware';
import { createNotificationsController } from '../controllers/notifications.controller';
import { createNotificationsService } from '../services/notifications.service';
import type { NotificationRepo } from '../types';

export function createNotificationsRouter(deps: { repo: NotificationRepo; jwtSecret: string }): Router {
	const router = Router();
	const controller = createNotificationsController(createNotificationsService(deps));
	const auth = requireAuth(deps.jwtSecret);

	router.get('/', auth, controller.list);
	router.post('/read-all', auth, controller.markAllRead);
	router.post('/:id/read', auth, controller.markRead);

	return router;
}
