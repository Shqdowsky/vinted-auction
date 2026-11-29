import type { Pool } from 'pg';

export interface UserRow {
	id: number;
	name: string;
	avatar: string | null;
	email: string;
	passwordHash: string;
	createdAt: Date;
}

export class EmailTakenError extends Error {
	constructor() {
		super('email_taken');
		this.name = 'EmailTakenError';
	}
}

export interface UserRepo {
	findByEmail(email: string): Promise<UserRow | null>;
	findById(id: number): Promise<UserRow | null>;
	/** Throws EmailTakenError when lower(email) already exists. */
	create(input: { name: string; email: string; passwordHash: string }): Promise<UserRow>;
}

interface DbUser {
	id: number;
	name: string;
	avatar: string | null;
	email: string;
	password_hash: string;
	created_at: Date;
}

const toRow = (r: DbUser): UserRow => ({
	id: r.id,
	name: r.name,
	avatar: r.avatar,
	email: r.email,
	passwordHash: r.password_hash,
	createdAt: r.created_at,
});

const COLUMNS = 'id, name, avatar, email, password_hash, created_at';
const UNIQUE_VIOLATION = '23505';

export function createPgUserRepo(pool: Pick<Pool, 'query'>): UserRepo {
	return {
		async findByEmail(email) {
			// Matches the unique index on lower(email).
			const res = await pool.query<DbUser>(`SELECT ${COLUMNS} FROM users WHERE lower(email) = lower($1)`, [email]);
			return res.rows[0] ? toRow(res.rows[0]) : null;
		},
		async findById(id) {
			const res = await pool.query<DbUser>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
			return res.rows[0] ? toRow(res.rows[0]) : null;
		},
		async create({ name, email, passwordHash }) {
			try {
				const res = await pool.query<DbUser>(
					`INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
					[name, email, passwordHash],
				);
				return toRow(res.rows[0]!);
			} catch (err) {
				// Relying on the unique index (not a prior SELECT) keeps duplicate detection race-free.
				if ((err as { code?: string }).code === UNIQUE_VIOLATION) throw new EmailTakenError();
				throw err;
			}
		},
	};
}
