import type { RequestHandler } from 'express';
import { z } from 'zod';
import { pageParam, parseNotificationId, parseOrThrow } from '../../validation';
import type { NotificationsService } from '../services/notifications.service';

const listQuerySchema = z.object({ page: pageParam.default(1) });

export interface NotificationsController {
	list: RequestHandler;
	markRead: RequestHandler;
	markAllRead: RequestHandler;
}

/** `req.userId` is set by requireAuth; the user never comes from the request itself. */
export function createNotificationsController(service: NotificationsService): NotificationsController {
	return {
		async list(req, res) {
			const { page } = parseOrThrow(listQuerySchema, req.query);
			res.json(await service.list(req.userId!, page));
		},

		async markRead(req, res) {
			res.json(await service.markRead(req.userId!, parseNotificationId(req.params.id as string)));
		},

		async markAllRead(req, res) {
			res.json(await service.markAllRead(req.userId!));
		},
	};
}
