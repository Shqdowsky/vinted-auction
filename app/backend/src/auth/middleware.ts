import type { RequestHandler } from 'express';
import { HttpError } from '../errors';
import { authenticateToken } from './token';

declare global {
	// eslint-disable-next-line @typescript-eslint/no-namespace
	namespace Express {
		interface Request {
			/** Set by requireAuth. */
			userId?: number;
		}
	}
}

/** "Auth: yes" endpoints: a missing or invalid token returns 401 { error: "unauthorized" }. */
export function requireAuth(jwtSecret: string): RequestHandler {
	return (req, _res, next) => {
		const [scheme, token] = (req.headers.authorization ?? '').split(' ');
		const userId = scheme === 'Bearer' && token ? authenticateToken(token, jwtSecret) : null;
		if (userId === null) {
			next(new HttpError(401, 'unauthorized', 'Missing or invalid token'));
			return;
		}
		req.userId = userId;
		next();
	};
}
