import type { RequestHandler } from 'express';
import { z } from 'zod';
import { parseOrThrow } from '../../validation';
import type { AuthService } from '../services/auth.service';

// Emails are stored and compared lowercase (api.md / task B1.3 notes).
const email = z
	.string()
	.trim()
	.pipe(z.email())
	.transform((s) => s.toLowerCase());

const registerSchema = z.object({
	name: z.string().trim().min(2).max(40),
	email,
	password: z.string().min(8),
});
const loginSchema = z.object({ email, password: z.string().min(1) });

export interface AuthController {
	register: RequestHandler;
	login: RequestHandler;
	me: RequestHandler;
}

/** HTTP side only: validate the request, call the service, choose the status code. */
export function createAuthController(service: AuthService): AuthController {
	return {
		async register(req, res) {
			const body = parseOrThrow(registerSchema, req.body);
			res.status(201).json(await service.register(body));
		},
		async login(req, res) {
			const body = parseOrThrow(loginSchema, req.body);
			res.json(await service.login(body));
		},
		async me(req, res) {
			res.json(await service.me(req.userId!));
		},
	};
}
