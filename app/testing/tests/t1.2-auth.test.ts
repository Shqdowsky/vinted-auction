import type { ChildProcess } from 'node:child_process';
import jwt from 'jsonwebtoken';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AuthResponse, MeResponse } from '@auction/shared';
import { readBackendEnv, TEST_API_URL, TEST_WEB_URL, testBackendEnv } from '../helpers/env';
import { runBackendScript, startBackend, stop, waitForHttp } from '../helpers/proc';

// T1.2 Auth API against api.md section 2 (v0.1.3). Runs on an isolated backend (port 4100, *_TEST database).

const SECRET = readBackendEnv().JWT_SECRET;
const run = Date.now().toString(36);
let n = 0;
const uniqueEmail = () => `t12-${run}-${++n}@example.com`;
const PASSWORD = 'password123';

let server: ChildProcess | undefined;
let log = '';

beforeAll(async () => {
	// Vitest does not guarantee file order; migrations are idempotent, so make this file self-sufficient.
	const migrated = runBackendScript('migrate', [], testBackendEnv());
	expect(migrated.code, migrated.out).toBe(0);
	server = startBackend(testBackendEnv());
	server.stdout?.on('data', (d: Buffer) => (log += d.toString()));
	server.stderr?.on('data', (d: Buffer) => (log += d.toString()));
	await waitForHttp(`${TEST_API_URL}/health`);
});
afterAll(() => stop(server));

interface Reply<T = unknown> {
	status: number;
	body: T;
}
async function call<T = unknown>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply<T>> {
	const res = await fetch(`${TEST_API_URL}${path}`, {
		method,
		headers: { ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
		body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
	});
	const text = await res.text();
	let parsed: unknown = text;
	try {
		parsed = JSON.parse(text);
	} catch {
		// non-JSON body stays as text and fails the assertions below
	}
	return { status: res.status, body: parsed as T };
}
const register = (over: Record<string, unknown> = {}) =>
	call<AuthResponse>('POST', '/auth/register', { name: 'Test User', email: uniqueEmail(), password: PASSWORD, ...over });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

type Err = { error: string; message?: string; details?: Record<string, string> };

describe('POST /auth/register', () => {
	it('201 with token and UserSelf, no password leaked', async () => {
		const email = uniqueEmail();
		const r = await register({ email, name: 'Ann Tester' });
		expect(r.status, log).toBe(201);
		expect(typeof r.body.token).toBe('string');
		expect(Object.keys(r.body.user).sort()).toEqual(['avatar', 'createdAt', 'email', 'id', 'name']);
		expect(r.body.user).toMatchObject({ name: 'Ann Tester', email, avatar: null });
		expect(Number.isInteger(r.body.user.id)).toBe(true);
		expect(new Date(r.body.user.createdAt).toISOString()).toBe(r.body.user.createdAt);
		expect(JSON.stringify(r.body)).not.toMatch(/password|hash/i);
	});

	it('token is HS256 with string sub = user id and 7 day expiry', async () => {
		const r = await register();
		const decoded = jwt.decode(r.body.token, { complete: true })!;
		expect(decoded.header.alg).toBe('HS256');
		const p = decoded.payload as jwt.JwtPayload;
		expect(p.sub).toBe(String(r.body.user.id));
		expect(typeof p.sub).toBe('string');
		expect(p.exp! - p.iat!).toBe(7 * 24 * 3600);
		expect(() => jwt.verify(r.body.token, SECRET)).not.toThrow();
	});

	it('409 email_taken for a duplicate email', async () => {
		const email = uniqueEmail();
		expect((await register({ email })).status).toBe(201);
		const dup = await call<Err>('POST', '/auth/register', { name: 'Other', email, password: PASSWORD });
		expect(dup.status).toBe(409);
		expect(dup.body.error).toBe('email_taken');
	});

	it.each([
		['bad email', { email: 'not-an-email' }, 'email'],
		['empty email', { email: '' }, 'email'],
		['password of 7 chars', { password: '1234567' }, 'password'],
		['empty password', { password: '' }, 'password'],
		['name of 1 char', { name: 'A' }, 'name'],
		['name of 41 chars', { name: 'x'.repeat(41) }, 'name'],
	])('400 validation_error for %s', async (_label, over, field) => {
		const r = await call<Err>('POST', '/auth/register', { name: 'Test User', email: uniqueEmail(), password: PASSWORD, ...over });
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('validation_error');
		expect(r.body.details, 'details: { field: reason }').toHaveProperty(field);
	});

	it('400 validation_error with details for every missing field', async () => {
		const r = await call<Err>('POST', '/auth/register', {});
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('validation_error');
		expect(Object.keys(r.body.details ?? {}).sort()).toEqual(['email', 'name', 'password']);
	});

	it('400 validation_error for malformed JSON and for a missing body', async () => {
		const bad = await call<Err>('POST', '/auth/register', '{"name": ', { 'content-type': 'application/json' });
		expect(bad.status).toBe(400);
		expect(bad.body.error).toBe('validation_error');
		const none = await call<Err>('POST', '/auth/register');
		expect(none.status).toBe(400);
		expect(none.body.error).toBe('validation_error');
	});

	it('accepts the boundary values: name 2 and 40 chars, password 8 chars', async () => {
		expect((await register({ name: 'Al' })).status).toBe(201);
		expect((await register({ name: 'x'.repeat(40) })).status).toBe(201);
		expect((await register({ password: '12345678' })).status).toBe(201);
	});
});

describe('POST /auth/login', () => {
	it('200 with token and the same UserSelf as register', async () => {
		const email = uniqueEmail();
		const reg = await register({ email });
		const r = await call<AuthResponse>('POST', '/auth/login', { email, password: PASSWORD });
		expect(r.status).toBe(200);
		expect(r.body.user).toEqual(reg.body.user);
		expect(typeof r.body.token).toBe('string');
	});

	it('401 invalid_credentials for a wrong password', async () => {
		const email = uniqueEmail();
		await register({ email });
		const r = await call<Err>('POST', '/auth/login', { email, password: 'wrong-password' });
		expect(r.status).toBe(401);
		expect(r.body.error).toBe('invalid_credentials');
	});

	it('401 invalid_credentials for an unknown email, identical to a wrong password', async () => {
		const email = uniqueEmail();
		await register({ email });
		const unknown = await call<Err>('POST', '/auth/login', { email: uniqueEmail(), password: PASSWORD });
		const wrong = await call<Err>('POST', '/auth/login', { email, password: 'wrong-password' });
		expect(unknown.status).toBe(401);
		expect(unknown.body.error).toBe('invalid_credentials');
		expect(unknown.body).toEqual(wrong.body);
	});

	it('400 validation_error when fields are missing', async () => {
		const r = await call<Err>('POST', '/auth/login', {});
		expect(r.status).toBe(400);
		expect(r.body.error).toBe('validation_error');
	});
});

describe('GET /auth/me', () => {
	it('200 { user } for a valid token', async () => {
		const reg = await register();
		const r = await call<MeResponse>('GET', '/auth/me', undefined, bearer(reg.body.token));
		expect(r.status).toBe(200);
		expect(r.body).toEqual({ user: reg.body.user });
	});

	it('works with a token from login too', async () => {
		const email = uniqueEmail();
		const reg = await register({ email });
		const login = await call<AuthResponse>('POST', '/auth/login', { email, password: PASSWORD });
		const r = await call<MeResponse>('GET', '/auth/me', undefined, bearer(login.body.token));
		expect(r.status).toBe(200);
		expect(r.body.user.id).toBe(reg.body.user.id);
	});

	const unauthorized = async (headers: Record<string, string>) => {
		const r = await call<Err>('GET', '/auth/me', undefined, headers);
		expect(r.status).toBe(401);
		expect(r.body.error).toBe('unauthorized');
	};

	it('401 unauthorized without a token', () => unauthorized({}));
	it('401 unauthorized for a malformed token', () => unauthorized(bearer('not.a.jwt')));
	it('401 unauthorized for the wrong scheme', async () => {
		const reg = await register();
		await unauthorized({ authorization: `Basic ${reg.body.token}` });
		await unauthorized({ authorization: reg.body.token });
	});
	it('401 unauthorized for "Bearer" with no token', () => unauthorized({ authorization: 'Bearer ' }));

	it('401 unauthorized for an expired token', async () => {
		const reg = await register();
		const expired = jwt.sign({}, SECRET, { subject: String(reg.body.user.id), expiresIn: -10, algorithm: 'HS256' });
		await unauthorized(bearer(expired));
	});

	it('401 unauthorized for a token signed with another secret', async () => {
		const reg = await register();
		const forged = jwt.sign({}, 'some-other-secret', { subject: String(reg.body.user.id), expiresIn: 60 });
		await unauthorized(bearer(forged));
	});

	it('401 unauthorized for an unsigned (alg none) token', async () => {
		const reg = await register();
		const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
		const none = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: String(reg.body.user.id), exp: 4_000_000_000 })}.`;
		await unauthorized(bearer(none));
	});

	it('401 unauthorized for a valid token whose user does not exist', async () => {
		await unauthorized(bearer(jwt.sign({}, SECRET, { subject: '2147483000', expiresIn: 60 })));
	});

	it('401 unauthorized for a token with a non-numeric sub', async () => {
		await unauthorized(bearer(jwt.sign({}, SECRET, { subject: 'abc', expiresIn: 60 })));
	});
});

describe('cross-cutting', () => {
	it('error bodies have the contract shape { error, message? }', async () => {
		const r = await call<Err>('GET', '/auth/me');
		expect(Object.keys(r.body).every((k) => ['error', 'message', 'details'].includes(k))).toBe(true);
	});

	it('CORS: the configured client origin is allowed, a foreign origin is not', async () => {
		const ok = await fetch(`${TEST_API_URL}/health`, { headers: { origin: TEST_WEB_URL } });
		expect(ok.headers.get('access-control-allow-origin')).toBe(TEST_WEB_URL);
		const evil = await fetch(`${TEST_API_URL}/health`, { headers: { origin: 'http://evil.example' } });
		expect(evil.headers.get('access-control-allow-origin')).toBeNull();
	});
});
