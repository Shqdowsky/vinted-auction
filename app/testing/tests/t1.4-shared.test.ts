import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import * as shared from '@auction/shared';
import { API_MD, BACKEND_DIR, FRONTEND_DIR, SHARED_DIR, TESTING_DIR } from '../helpers/env';
import { localBin } from '../helpers/proc';

// T1.4 Shared package: read-only checks of app/shared against api.md (the oracle).

const apiMd = readFileSync(API_MD, 'utf8');
const isWin = process.platform === 'win32';

describe('exports match api.md', () => {
	it('CATEGORIES equals the fixed enum of api.md section 0', () => {
		const line = /Categories \(fixed enum\): (.+)/.exec(apiMd)![1];
		const fromDoc = [...line.matchAll(/`([a-z]+)`/g)].map((m) => m[1]);
		expect(fromDoc).toHaveLength(7);
		expect([...shared.CATEGORIES]).toEqual(fromDoc);
	});

	it('AUCTION_STATUSES equals active | ended | unsold', () => {
		expect([...shared.AUCTION_STATUSES]).toEqual(['active', 'ended', 'unsold']);
	});

	it('ERROR_CODES equals every error code that appears in api.md', () => {
		const fromDoc = new Set([...apiMd.matchAll(/error: "([a-z_]+)"/g)].map((m) => m[1]));
		// Not written as `error: "..."` in the document but named in it.
		for (const code of ['internal_error', 'too_many_rooms']) {
			expect(apiMd, `${code} must be mentioned in api.md`).toContain(code);
			fromDoc.add(code);
		}
		expect([...shared.ERROR_CODES].sort()).toEqual([...fromDoc].sort());
	});

	it('numeric constants match api.md', () => {
		expect(shared.PAGE_SIZE).toBe(20); // "fixed pageSize=20"
		expect(shared.ANTI_SNIPING_SECONDS).toBe(120); // "endsAt - now <= 120s"
		expect(shared.BID_RATE_LIMIT).toBe(5); // "max 5 bids per user per 60 s"
		expect(shared.BID_RATE_WINDOW_SECONDS).toBe(60);
		expect(apiMd).toMatch(/fixed `pageSize=20`/);
		expect(apiMd).toMatch(/max \*\*5 bids per user per 60 s\*\*/);
		expect(apiMd).toMatch(/<= 120s/);
	});

	it('exports constants only (no unexpected runtime exports); Phase 2 adds the sort and default constants, Phase 3 the creation limits', () => {
		expect(Object.keys(shared).sort()).toEqual(
			[
				'ALLOWED_IMAGE_MIME_TYPES', 'ANTI_SNIPING_SECONDS', 'AUCTION_SORTS', 'AUCTION_STATUSES', 'BID_RATE_LIMIT',
				'BID_RATE_WINDOW_SECONDS', 'CATEGORIES', 'DEFAULT_AUCTION_SORT', 'DEFAULT_AUCTION_STATUS', 'ERROR_CODES',
				'IMAGE_FIELD_NAME', 'MAX_AUCTION_DURATION_DAYS', 'MAX_DESCRIPTION_LENGTH', 'MAX_IMAGES', 'MAX_IMAGE_BYTES',
				'MAX_TITLE_LENGTH', 'MIN_DESCRIPTION_LENGTH', 'MIN_INCREMENT', 'MIN_START_PRICE', 'MIN_TITLE_LENGTH', 'PAGE_SIZE',
			].sort(),
		);
		const s = shared as Record<string, unknown>;
		expect([...(s.AUCTION_SORTS as string[])].sort()).toEqual(['ending_soon', 'newest', 'price_asc', 'price_desc']);
		expect(s.DEFAULT_AUCTION_SORT).toBe('newest');
		expect(s.DEFAULT_AUCTION_STATUS).toBe('active');
		// api.md POST /auctions: title 3-100, description 0-2000, startPrice >= 100, minIncrement >= 50, 1-5 images of max 5 MB, endsAt <= 14 d.
		expect([s.MIN_TITLE_LENGTH, s.MAX_TITLE_LENGTH, s.MIN_DESCRIPTION_LENGTH, s.MAX_DESCRIPTION_LENGTH]).toEqual([3, 100, 0, 2000]);
		expect([s.MIN_START_PRICE, s.MIN_INCREMENT, s.MAX_IMAGES, s.MAX_IMAGE_BYTES, s.MAX_AUCTION_DURATION_DAYS]).toEqual([100, 50, 5, 5 * 1024 * 1024, 14]);
		expect([...(s.ALLOWED_IMAGE_MIME_TYPES as string[])].sort()).toEqual(['image/jpeg', 'image/png', 'image/webp']);
	});
});

describe('package wiring', () => {
	it('package.json points main/types at src/index.ts and is named @auction/shared', () => {
		const pkg = JSON.parse(readFileSync(path.join(SHARED_DIR, 'package.json'), 'utf8'));
		expect(pkg.name).toBe('@auction/shared');
		expect(pkg.main).toBe('src/index.ts');
		expect(pkg.types).toBe('src/index.ts');
	});

	it.each([
		['backend', BACKEND_DIR],
		['frontend', FRONTEND_DIR],
	])('%s depends on "file:../shared" and has it installed', (_name, dir) => {
		const pkg = JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
		expect(pkg.dependencies['@auction/shared']).toBe('file:../shared');
		const installed = path.join(dir, 'node_modules', '@auction', 'shared');
		expect(existsSync(installed)).toBe(true);
		expect(realpathSync(installed)).toBe(realpathSync(SHARED_DIR));
	});
});

describe('clean `npm install` of file:../shared, then import under tsx, tsc and Vitest', () => {
	const dir = mkdtempSync(path.join(os.tmpdir(), 'auction-shared-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));

	const sh = (cmd: string, args: string[]) =>
		spawnSync(cmd, args, { cwd: dir, encoding: 'utf8', shell: isWin, timeout: 120_000 });
	const output = (r: ReturnType<typeof sh>) => `${r.stdout}${r.stderr}`;

	it('installs', () => {
		writeFileSync(
			path.join(dir, 'package.json'),
			JSON.stringify({ name: 'consumer', private: true, type: 'module', dependencies: { '@auction/shared': `file:${SHARED_DIR.replace(/\\/g, '/')}` } }),
		);
		writeFileSync(
			path.join(dir, 'tsconfig.json'),
			JSON.stringify({ compilerOptions: { target: 'ES2022', module: 'ESNext', moduleResolution: 'Bundler', strict: true, noEmit: true, skipLibCheck: true, types: ['node'], typeRoots: [path.join(TESTING_DIR, 'node_modules', '@types')] }, include: ['*.ts'] }),
		);
		const r = sh(isWin ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund']);
		expect(r.status, output(r)).toBe(0);
		expect(existsSync(path.join(dir, 'node_modules', '@auction', 'shared', 'src', 'index.ts'))).toBe(true);
	});

	it('imports under tsx', () => {
		writeFileSync(
			path.join(dir, 'run.ts'),
			"import { CATEGORIES, ERROR_CODES, PAGE_SIZE } from '@auction/shared';\nimport type { UserSelf } from '@auction/shared';\nconst u: UserSelf = { id: 1, name: 'A', avatar: null, email: 'a@b.co', createdAt: '2026-11-27T14:00:00.000Z' };\nconsole.log(JSON.stringify([CATEGORIES.length, ERROR_CODES.length, PAGE_SIZE, u.id]));\n",
		);
		const r = sh(localBin('tsx'), ['run.ts']);
		expect(r.status, output(r)).toBe(0);
		expect(JSON.parse(r.stdout.trim().split('\n').pop()!)).toEqual([7, shared.ERROR_CODES.length, 20, 1]);
	});

	it('type-checks every api.md auth shape with tsc --noEmit', () => {
		writeFileSync(
			path.join(dir, 'types.ts'),
			`import type { AuthResponse, Category, ErrorBody, ErrorCode, LoginRequest, MeResponse, Paged, RegisterRequest, User, UserSelf } from '@auction/shared';
const user: User = { id: 1, name: 'A', avatar: null };
const self: UserSelf = { ...user, email: 'a@b.co', createdAt: '2026-11-27T14:00:00.000Z' };
export const reg: RegisterRequest = { name: 'A', email: 'a@b.co', password: 'password123' };
export const login: LoginRequest = { email: 'a@b.co', password: 'password123' };
export const auth: AuthResponse = { token: 't', user: self };
export const me: MeResponse = { user: self };
export const err: ErrorBody = { error: 'email_taken', message: 'x', details: { email: 'x' } };
export const page: Paged<User> = { items: [user], page: 1, pageSize: 20, total: 1 };
export const cat: Category = 'women';
export const code: ErrorCode = 'rate_limited';
// @ts-expect-error avatar is url or null, never undefined
export const badAvatar: User = { id: 1, name: 'A' };
// @ts-expect-error api.md has no category "entertainment" (removed in 0.1.1)
export const badCat: Category = 'entertainment';
// @ts-expect-error ids are integers, not strings
export const badId: User = { id: '1', name: 'A', avatar: null };
// @ts-expect-error unknown error codes are rejected
export const badCode: ErrorCode = 'teapot';
`,
		);
		const r = sh(localBin('tsc'), ['--noEmit', '-p', 'tsconfig.json']);
		expect(r.status, output(r)).toBe(0);
	});

	it('imports under Vitest (Vite)', () => {
		writeFileSync(
			path.join(dir, 'shared.test.ts'),
			"import { expect, it } from 'vitest';\nimport { CATEGORIES, PAGE_SIZE } from '@auction/shared';\nit('imports', () => { expect(CATEGORIES).toHaveLength(7); expect(PAGE_SIZE).toBe(20); });\n",
		);
		const r = sh(localBin('vitest'), ['run', '--root', dir]);
		expect(r.status, output(r)).toBe(0);
	});
});
