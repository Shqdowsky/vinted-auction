import jwt from 'jsonwebtoken';

const EXPIRES_IN_SECONDS = 7 * 24 * 3600; // api.md: tokens expire in 7 days

/** Payload is `{ sub: "<userId>" }` (api.md 0.1.3): `sub` is a string per RFC 7519, converted back with Number() when read. */
export function signToken(userId: number, secret: string): string {
	return jwt.sign({}, secret, { subject: String(userId), expiresIn: EXPIRES_IN_SECONDS, algorithm: 'HS256' });
}

/**
 * Returns the user id for a valid, unexpired token, otherwise null.
 * Pure function (no Express types) so the Socket.IO handshake can reuse it in a later phase.
 */
export function authenticateToken(token: string, secret: string): number | null {
	try {
		// Pin the algorithm so a token cannot downgrade verification to `none`.
		const payload = jwt.verify(token, secret, { algorithms: ['HS256'] });
		if (typeof payload === 'string' || typeof payload.sub !== 'string') return null;
		const id = Number(payload.sub);
		return Number.isInteger(id) && id > 0 ? id : null;
	} catch {
		return null;
	}
}
