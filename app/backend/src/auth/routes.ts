import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import type { AuthResponse, MeResponse, UserSelf } from '@auction/shared';
import { HttpError } from '../errors';
import { parseOrThrow } from '../validation';
import { requireAuth } from './middleware';
import { signToken } from './token';
import { EmailTakenError } from './userRepo';
import type { UserRepo, UserRow } from './userRepo';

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

export function toUserSelf(row: UserRow): UserSelf {
	return { id: row.id, name: row.name, avatar: row.avatar, email: row.email, createdAt: row.createdAt.toISOString() };
}

export interface AuthDeps {
	repo: UserRepo;
	jwtSecret: string;
	/** bcrypt cost; tests lower it for speed. */
	bcryptRounds?: number;
}

export function createAuthRouter({ repo, jwtSecret, bcryptRounds = 10 }: AuthDeps): Router {
	const router = Router();
	// Compared against when the email is unknown so both failure paths cost one bcrypt compare.
	const dummyHash = bcrypt.hash('not-a-real-password', bcryptRounds);

	router.post('/register', async (req, res) => {
		const body = parseOrThrow(registerSchema, req.body);
		const passwordHash = await bcrypt.hash(body.password, bcryptRounds);
		let row: UserRow;
		try {
			row = await repo.create({ name: body.name, email: body.email, passwordHash });
		} catch (err) {
			if (err instanceof EmailTakenError) throw new HttpError(409, 'email_taken', 'Email is already registered');
			throw err;
		}
		const response: AuthResponse = { token: signToken(row.id, jwtSecret), user: toUserSelf(row) };
		res.status(201).json(response);
	});

	router.post('/login', async (req, res) => {
		const body = parseOrThrow(loginSchema, req.body);
		const row = await repo.findByEmail(body.email);
		const ok = await bcrypt.compare(body.password, row ? row.passwordHash : await dummyHash);
		if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'Wrong email or password');
		const response: AuthResponse = { token: signToken(row.id, jwtSecret), user: toUserSelf(row) };
		res.json(response);
	});

	router.get('/me', requireAuth(jwtSecret), async (req, res) => {
		const row = await repo.findById(req.userId!);
		// A valid token for a user that no longer exists is treated as unauthenticated.
		if (!row) throw new HttpError(401, 'unauthorized', 'User no longer exists');
		const response: MeResponse = { user: toUserSelf(row) };
		res.json(response);
	});

	return router;
}
