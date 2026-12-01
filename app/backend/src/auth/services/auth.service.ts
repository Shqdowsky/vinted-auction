import bcrypt from 'bcryptjs';
import type { AuthResponse, MeResponse, UserSelf } from '@auction/shared';
import { HttpError } from '../../errors';
import { signToken } from '../token';
import { EmailTakenError } from '../userRepo';
import type { UserRepo, UserRow } from '../userRepo';

export function toUserSelf(row: UserRow): UserSelf {
	return { id: row.id, name: row.name, avatar: row.avatar, email: row.email, createdAt: row.createdAt.toISOString() };
}

export interface AuthServiceDeps {
	repo: UserRepo;
	jwtSecret: string;
	/** bcrypt cost; tests lower it for speed. */
	bcryptRounds?: number;
}

export interface AuthService {
	register(input: { name: string; email: string; password: string }): Promise<AuthResponse>;
	login(input: { email: string; password: string }): Promise<AuthResponse>;
	me(userId: number): Promise<MeResponse>;
}

export function createAuthService({ repo, jwtSecret, bcryptRounds = 10 }: AuthServiceDeps): AuthService {
	// Compared against when the email is unknown so both failure paths cost one bcrypt compare.
	const dummyHash = bcrypt.hash('not-a-real-password', bcryptRounds);

	return {
		async register(input) {
			const passwordHash = await bcrypt.hash(input.password, bcryptRounds);
			let row: UserRow;
			try {
				row = await repo.create({ name: input.name, email: input.email, passwordHash });
			} catch (err) {
				if (err instanceof EmailTakenError) throw new HttpError(409, 'email_taken', 'Email is already registered');
				throw err;
			}
			return { token: signToken(row.id, jwtSecret), user: toUserSelf(row) };
		},

		async login(input) {
			const row = await repo.findByEmail(input.email);
			const ok = await bcrypt.compare(input.password, row ? row.passwordHash : await dummyHash);
			if (!row || !ok) throw new HttpError(401, 'invalid_credentials', 'Wrong email or password');
			return { token: signToken(row.id, jwtSecret), user: toUserSelf(row) };
		},

		async me(userId) {
			const row = await repo.findById(userId);
			// A valid token for a user that no longer exists is treated as unauthenticated.
			if (!row) throw new HttpError(401, 'unauthorized', 'User no longer exists');
			return { user: toUserSelf(row) };
		},
	};
}
