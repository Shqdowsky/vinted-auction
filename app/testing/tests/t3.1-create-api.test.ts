/* eslint-disable @typescript-eslint/no-explicit-any -- JSON bodies and SQL rows are untyped in tests */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Redis } from 'ioredis';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CATEGORIES, MAX_IMAGE_BYTES } from '@auction/shared';
import { BACKEND_DIR, readBackendEnv, TEST_API_URL, testBackendEnv } from '../helpers/env';
import { localBin, runBackendScript, startBackend, stop, waitForHttp } from '../helpers/proc';

// T3.1 POST /auctions against api.md section 3 and 8 (v0.1.3). Isolated stack: backend :4100 on *_TEST database and Redis,
// MIN_AUCTION_SECONDS=60 so short auctions can be created. Every auction, hash, job, file and user made here is removed afterwards.

const MIN_SECONDS = 60;
const raw = readBackendEnv();
const env = testBackendEnv({ MIN_AUCTION_SECONDS: String(MIN_SECONDS) });
const UPLOADS = path.join(BACKEND_DIR, 'uploads');
const QUEUE = 'bull:auction-end';
const run = Date.now().toString(36);

let pool: pg.Pool;
let redis: Redis;
let server: ChildProcess | undefined;
let log = '';
const createdIds = new Set<number>();
const createdUsers: number[] = [];
const createdFiles = new Set<string>();
const uploadsBefore = new Set<string>(existsSync(UPLOADS) ? readdirSync(UPLOADS) : []);

const sql = async <T = any>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];
const uploadsNow = () => new Set(readdirSync(UPLOADS));
const newFiles = () => [...uploadsNow()].filter((f) => !uploadsBefore.has(f) && !createdFiles.has(f));

// ---- images --------------------------------------------------------------------------------------------------------

function png(size = 64): Buffer {
	const b = Buffer.alloc(size, 7);
	Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
	return b;
}
function jpeg(size = 64): Buffer {
	const b = Buffer.alloc(size, 7);
	Buffer.from([0xff, 0xd8, 0xff, 0xe0]).copy(b);
	return b;
}
function webp(size = 64): Buffer {
	const b = Buffer.alloc(size, 7);
	b.write('RIFF', 0, 'ascii');
	b.writeUInt32LE(size - 8, 4);
	b.write('WEBP', 8, 'ascii');
	return b;
}
interface FileSpec {
	name?: string;
	type?: string;
	data?: Buffer;
	field?: string;
}

// ---- requests ------------------------------------------------------------------------------------------------------

const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();
function goodFields(over: Record<string, string | undefined> = {}): Record<string, string | undefined> {
	return {
		title: `T3 auction ${run}`,
		description: 'Created by the T3.1 suite',
		category: 'women',
		startPrice: '1250',
		minIncrement: '100',
		endsAt: inMinutes(30),
		...over,
	};
}
function form(fields: Record<string, string | undefined>, files: FileSpec[]): FormData {
	const fd = new FormData();
	for (const [k, v] of Object.entries(fields)) if (v !== undefined) fd.append(k, v);
	files.forEach((f, i) => {
		fd.append(f.field ?? 'images', new Blob([new Uint8Array(f.data ?? png())], { type: f.type ?? 'image/png' }), f.name ?? `pic${i}.png`);
	});
	return fd;
}
interface Res {
	status: number;
	body: any;
	text: string;
	type: string;
}
async function post(token: string | null, body: BodyInit, headers: Record<string, string> = {}, base = TEST_API_URL): Promise<Res> {
	const res = await fetch(`${base}/auctions`, {
		method: 'POST',
		headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
		body,
	});
	const text = await res.text();
	let parsed: any = null;
	try {
		parsed = JSON.parse(text);
	} catch {
		// stays null; assertions on `body` then fail loudly (an HTML error page would land here)
	}
	return { status: res.status, body: parsed, text, type: res.headers.get('content-type') ?? '' };
}
/** Creates through the API and remembers the id (and its files) for cleanup. */
async function create(token: string, fields = goodFields(), files: FileSpec[] = [{}]): Promise<Res> {
	const r = await post(token, form(fields, files));
	const auction = r.body?.auction;
	if (auction?.id) {
		createdIds.add(auction.id);
		for (const img of auction.images ?? []) createdFiles.add(String(img.url).replace('/uploads/', ''));
	}
	return r;
}
async function get(p: string): Promise<{ status: number; body: any; type: string; bytes: Buffer }> {
	const res = await fetch(`${TEST_API_URL}${p}`);
	const bytes = Buffer.from(await res.arrayBuffer());
	let body: any = null;
	try {
		body = JSON.parse(bytes.toString('utf8'));
	} catch {
		// binary
	}
	return { status: res.status, body, type: res.headers.get('content-type') ?? '', bytes };
}

async function registerUser(label: string): Promise<{ id: number; token: string; name: string }> {
	const name = `T3 ${label}`;
	const res = await fetch(`${TEST_API_URL}/auth/register`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ name, email: `t31-${run}-${label}@example.com`, password: 'password123' }),
	});
	const b: any = await res.json();
	createdUsers.push(b.user.id);
	return { id: b.user.id, token: b.token, name };
}

async function counts() {
	const [a] = await sql<{ n: number }>('SELECT count(*)::int n FROM auctions');
	const [i] = await sql<{ n: number }>('SELECT count(*)::int n FROM auction_images');
	return { auctions: a!.n, images: i!.n };
}
async function jobInfo(id: number) {
	const h = await redis.hgetall(`${QUEUE}:end-auction-${id}`);
	const score = await redis.zscore(`${QUEUE}:delayed`, `end-auction-${id}`);
	return { exists: Object.keys(h).length > 0, delay: Number(h.delay), delayed: score !== null };
}

let seller: { id: number; token: string; name: string };
let other: { id: number; token: string; name: string };

beforeAll(async () => {
	expect(raw.DATABASE_URL_TEST).not.toBe(raw.DATABASE_URL);
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST });
	redis = new Redis(raw.REDIS_URL_TEST);
	const mig = runBackendScript('migrate', [], env);
	expect(mig.code, mig.out).toBe(0);
	server = startBackend(env);
	server.stdout?.on('data', (d: Buffer) => (log += d.toString()));
	server.stderr?.on('data', (d: Buffer) => (log += d.toString()));
	await waitForHttp(`${TEST_API_URL}/health`);
	seller = await registerUser('seller');
	other = await registerUser('other');
});

afterAll(async () => {
	stop(server);
	try {
		const ids = [...createdIds];
		if (ids.length > 0) {
			await sql('DELETE FROM auctions WHERE id = ANY($1)', [ids]);
			for (const id of ids) {
				await redis.del(`auction:${id}`, `${QUEUE}:end-auction-${id}`);
				await redis.zrem(`${QUEUE}:delayed`, `end-auction-${id}`);
			}
		}
		await sql('DELETE FROM auctions WHERE seller_id = ANY($1)', [createdUsers]);
		await sql('DELETE FROM users WHERE id = ANY($1)', [createdUsers]);
		for (const f of createdFiles) rmSync(path.join(UPLOADS, f), { force: true });
		for (const f of newFiles()) rmSync(path.join(UPLOADS, f), { force: true });
	} finally {
		await pool?.end();
		redis?.disconnect();
	}
});

// ---- happy path ----------------------------------------------------------------------------------------------------

describe('T3.1 happy path', () => {
	it('201 matches AuctionDetail exactly; images keep upload order; seller is the token user', async () => {
		const before = Date.now();
		const endsAt = inMinutes(30);
		const r = await create(seller.token, goodFields({ endsAt }), [
			{ name: 'a.png', type: 'image/png', data: png() },
			{ name: 'b.jpg', type: 'image/jpeg', data: jpeg() },
			{ name: 'c.webp', type: 'image/webp', data: webp() },
		]);
		expect(r.status, r.text + log).toBe(201);
		expect(r.type).toMatch(/application\/json/);
		const a = r.body.auction;
		expect(Object.keys(r.body)).toEqual(['auction']);
		expect(Object.keys(a).sort()).toEqual(
			['bidCount', 'category', 'createdAt', 'currentPrice', 'description', 'endsAt', 'finalPrice', 'id', 'images', 'leaderId', 'minIncrement', 'seller', 'serverTime', 'startPrice', 'status', 'title', 'winner'].sort(),
		);
		expect(a).toMatchObject({
			title: `T3 auction ${run}`,
			description: 'Created by the T3.1 suite',
			category: 'women',
			status: 'active',
			startPrice: 1250,
			currentPrice: 1250,
			minIncrement: 100,
			bidCount: 0,
			leaderId: null,
			winner: null,
			finalPrice: null,
			endsAt,
		});
		expect(a.seller).toMatchObject({ id: seller.id, name: seller.name, avatar: null, auctionsSold: 0 });
		expect(Object.keys(a.seller).sort()).toEqual(['auctionsSold', 'avatar', 'id', 'memberSince', 'name']);
		expect(a.images.map((i: any) => i.position)).toEqual([0, 1, 2]);
		expect(a.images.map((i: any) => path.extname(i.url))).toEqual(['.png', '.jpg', '.webp']);
		expect(Date.parse(a.serverTime)).toBeGreaterThanOrEqual(before - 1000);
		expect(Date.parse(a.serverTime)).toBeLessThanOrEqual(Date.now() + 1000);
		expect(Math.abs(Date.parse(a.createdAt) - Date.now())).toBeLessThan(10_000);
	});

	it('1 image and 5 images are accepted; every format is accepted', async () => {
		const one = await create(seller.token, goodFields(), [{ name: 'x.jpg', type: 'image/jpeg', data: jpeg() }]);
		expect(one.status).toBe(201);
		expect(one.body.auction.images).toHaveLength(1);
		const five = await create(seller.token, goodFields(), [
			{ data: png() },
			{ data: jpeg(), name: 'b.jpg', type: 'image/jpeg' },
			{ data: webp(), name: 'c.webp', type: 'image/webp' },
			{ data: png() },
			{ data: png() },
		]);
		expect(five.status).toBe(201);
		expect(five.body.auction.images.map((i: any) => i.position)).toEqual([0, 1, 2, 3, 4]);
	});

	it('every category is accepted', async () => {
		for (const category of CATEGORIES) {
			const r = await create(seller.token, goodFields({ category }));
			expect(r.status, `${category}: ${r.text}`).toBe(201);
			expect(r.body.auction.category).toBe(category);
		}
	});

	it('side effects: one row + images, Redis hash with api.md section 8 fields, one delayed BullMQ job, files served', async () => {
		const ends = new Date(Date.now() + 45 * 60_000);
		const t0 = Date.now();
		const r = await create(seller.token, goodFields({ endsAt: ends.toISOString(), startPrice: '700', minIncrement: '75' }), [
			{ name: 'a.png', data: png(100) },
			{ name: 'b.jpg', type: 'image/jpeg', data: jpeg(120) },
			{ name: 'c.webp', type: 'image/webp', data: webp(140) },
		]);
		const t1 = Date.now();
		expect(r.status).toBe(201);
		const id = r.body.auction.id;

		const rows = await sql('SELECT * FROM auctions WHERE id=$1', [id]);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ seller_id: seller.id, start_price: 700, min_increment: 75, current_price: 700, status: 'active', winner_id: null, final_price: null });
		expect(new Date(rows[0].ends_at).toISOString()).toBe(ends.toISOString());
		const imgs = await sql('SELECT position, url FROM auction_images WHERE auction_id=$1 ORDER BY position', [id]);
		expect(imgs.map((i) => i.position)).toEqual([0, 1, 2]);
		expect(imgs.map((i) => i.url)).toEqual(r.body.auction.images.map((i: any) => i.url));

		expect(await redis.hgetall(`auction:${id}`)).toEqual({
			current_price: '700',
			leader_id: '',
			bid_count: '0',
			ends_at: String(ends.getTime()),
			status: 'active',
			seller_id: String(seller.id),
			start_price: '700',
			min_increment: '75',
		});
		expect(await redis.ttl(`auction:${id}`)).toBe(-1); // must not expire on its own

		const job = await jobInfo(id);
		expect(job.exists).toBe(true);
		expect(job.delayed).toBe(true);
		expect(job.delay).toBeGreaterThanOrEqual(ends.getTime() - t1 - 50);
		expect(job.delay).toBeLessThanOrEqual(ends.getTime() - t0 + 50);
		const jobData = await redis.hget(`${QUEUE}:end-auction-${id}`, 'data');
		expect(JSON.parse(jobData!)).toEqual({ auctionId: id });

		const wantTypes = ['image/png', 'image/jpeg', 'image/webp'];
		const wantBytes = [png(100), jpeg(120), webp(140)];
		for (const [i, img] of r.body.auction.images.entries()) {
			const f = await get(img.url);
			expect(f.status, img.url).toBe(200);
			expect(f.type).toContain(wantTypes[i]);
			expect(f.bytes.equals(wantBytes[i]!)).toBe(true);
		}
	});

	it('visible in GET /auctions (first, newest) and GET /auctions/:id; other seed data untouched', async () => {
		const r = await create(seller.token, goodFields({ title: `Newest ${run}` }));
		const id = r.body.auction.id;
		const list = await get('/auctions');
		expect(list.body.items[0].id).toBe(id);
		expect(list.body.items[0]).toMatchObject({ title: `Newest ${run}`, status: 'active', bidCount: 0, currentPrice: 1250, startPrice: 1250 });
		expect(list.body.items[0].image).toBe(r.body.auction.images[0].url);
		const detail = await get(`/auctions/${id}`);
		expect(detail.status).toBe(200);
		expect({ ...detail.body.auction, serverTime: null }).toEqual({ ...r.body.auction, serverTime: null });
	});

	it('stored file name is random and never the client name or extension trick', async () => {
		const r = await create(seller.token, goodFields(), [
			{ name: '../../evil name.png', data: png() },
			{ name: 'photo.jpg', type: 'image/png', data: png() }, // png bytes behind a .jpg name
		]);
		expect(r.status).toBe(201);
		const urls = r.body.auction.images.map((i: any) => i.url as string);
		for (const u of urls) {
			expect(u).toMatch(/^\/uploads\/[0-9a-f]{32}\.(png|jpg|webp)$/);
			expect(u).not.toContain('evil');
			expect(u).not.toContain('photo');
		}
		expect(urls[1]).toMatch(/\.png$/); // extension follows the real bytes
		expect(new Set(urls).size).toBe(2);
	});
});

// ---- images --------------------------------------------------------------------------------------------------------

describe('T3.1 image validation: 400 validation_error with details.images, nothing created', () => {
	async function rejected(files: FileSpec[], fields = goodFields()) {
		const before = await counts();
		const r = await post(seller.token, form(fields, files));
		expect(r.type, r.text.slice(0, 200)).toMatch(/application\/json/);
		expect(r.status, r.text).toBe(400);
		expect(r.body.error).toBe('validation_error');
		expect(typeof r.body.details?.images, JSON.stringify(r.body)).toBe('string');
		expect(await counts()).toEqual(before);
		expect(newFiles()).toEqual([]);
		return r;
	}

	it('0 files', () => rejected([]));
	it('6 files', () => rejected(Array.from({ length: 6 }, () => ({}))));
	it('a file one byte over 5 MB', () => rejected([{ data: png(MAX_IMAGE_BYTES + 1) }]));
	it('a text file renamed .png', () => rejected([{ name: 'a.png', type: 'image/png', data: Buffer.from('hello, I am not an image at all') }]));
	it('an exe renamed .png', () => rejected([{ name: 'a.png', type: 'image/png', data: Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 1)]) }]));
	it('a gif (even with a png mime type)', () => rejected([{ name: 'a.gif', type: 'image/png', data: Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(100)]) }]));
	it('RIFF that is not WEBP (a wav)', () => rejected([{ name: 'a.webp', type: 'image/webp', data: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE'), Buffer.alloc(40)]) }]));
	it('an empty file', () => rejected([{ data: Buffer.alloc(0) }]));
	it('a wrong field name', () => rejected([{ field: 'image' }]));
	it('one bad file among good ones', () => rejected([{}, { name: 'x.png', data: Buffer.from('nope nope nope') }, {}]));

	it('exactly 5 MB is accepted', async () => {
		const r = await create(seller.token, goodFields(), [{ data: png(MAX_IMAGE_BYTES) }]);
		expect(r.status, r.text).toBe(201);
	});
});

// ---- fields --------------------------------------------------------------------------------------------------------

describe('T3.1 field validation: 400, error names the right field, nothing created', () => {
	async function bad(over: Record<string, string | undefined>, field: string) {
		const before = await counts();
		const r = await post(seller.token, form(goodFields(over), [{}]));
		expect(r.status, r.text).toBe(400);
		expect(r.body.error).toBe('validation_error');
		expect(Object.keys(r.body.details), JSON.stringify(r.body)).toEqual([field]);
		expect(await counts()).toEqual(before);
		expect(newFiles()).toEqual([]);
	}
	async function good(over: Record<string, string | undefined>) {
		const r = await create(seller.token, goodFields(over));
		expect(r.status, `${JSON.stringify(over).slice(0, 80)} -> ${r.text.slice(0, 300)}`).toBe(201);
		return r.body.auction;
	}

	it('title: 2 rejected, 3 / 100 accepted, 101 rejected, whitespace-only rejected', async () => {
		await bad({ title: 'ab' }, 'title');
		await bad({ title: '   ' }, 'title');
		await bad({ title: ' ab ' }, 'title');
		await bad({ title: 'x'.repeat(101) }, 'title');
		await bad({ title: undefined }, 'title');
		expect((await good({ title: 'abc' })).title).toBe('abc');
		expect((await good({ title: 'y'.repeat(100) })).title).toHaveLength(100);
		expect((await good({ title: '  padded  ' })).title).toBe('padded');
	});

	it('description: empty and missing allowed, 2000 accepted, 2001 rejected', async () => {
		expect((await good({ description: '' })).description).toBe('');
		expect((await good({ description: undefined })).description).toBe('');
		expect((await good({ description: 'd'.repeat(2000) })).description).toHaveLength(2000);
		await bad({ description: 'd'.repeat(2001) }, 'description');
	});

	it('category: unknown, wrong case and missing are rejected', async () => {
		await bad({ category: 'entertainment' }, 'category');
		await bad({ category: 'Women' }, 'category');
		await bad({ category: '' }, 'category');
		await bad({ category: undefined }, 'category');
	});

	it('startPrice: 99 rejected, 100 accepted; non-integer and text rejected', async () => {
		await bad({ startPrice: '99' }, 'startPrice');
		expect((await good({ startPrice: '100' })).startPrice).toBe(100);
		for (const v of ['12.5', '1e3', 'abc', '', '-100', ' 100', '0x64', '999999999999', undefined]) await bad({ startPrice: v }, 'startPrice');
	});

	it('minIncrement: 49 rejected, 50 accepted; non-integer and text rejected', async () => {
		await bad({ minIncrement: '49' }, 'minIncrement');
		expect((await good({ minIncrement: '50' })).minIncrement).toBe(50);
		for (const v of ['12.5', '1e3', 'abc', '', '-50', undefined]) await bad({ minIncrement: v }, 'minIncrement');
	});

	it('endsAt: invalid text, past, and the lower bound (now + MIN_AUCTION_SECONDS)', async () => {
		for (const v of ['tomorrow', '', '2026-13-45T10:00:00Z', '2026-02-31T10:00:00Z', String(Date.now() + 3_600_000), undefined]) await bad({ endsAt: v }, 'endsAt');
		await bad({ endsAt: new Date(Date.now() - 3_600_000).toISOString() }, 'endsAt');
		await bad({ endsAt: new Date(Date.now() + (MIN_SECONDS - 5) * 1000).toISOString() }, 'endsAt');
		await good({ endsAt: new Date(Date.now() + (MIN_SECONDS + 10) * 1000).toISOString() });
	});

	it('endsAt: upper bound is now + 14 days', async () => {
		const day = 24 * 3600_000;
		await good({ endsAt: new Date(Date.now() + 14 * day - 60_000).toISOString() });
		await bad({ endsAt: new Date(Date.now() + 14 * day + 60_000).toISOString() }, 'endsAt');
	});

	it('several wrong fields are all named', async () => {
		const r = await post(seller.token, form(goodFields({ title: 'a', startPrice: '1', category: 'zzz' }), []));
		expect(r.status).toBe(400);
		expect(Object.keys(r.body.details).sort()).toEqual(['category', 'images', 'startPrice', 'title']);
	});
});

// ---- auth ----------------------------------------------------------------------------------------------------------

describe('T3.1 auth: 401 unauthorized and nothing is created', () => {
	const expired = () => jwt.sign({ sub: String(seller.id) }, raw.JWT_SECRET!, { expiresIn: -10 });
	const cases: Array<[string, () => string | null, Record<string, string>?]> = [
		['no token', () => null],
		['malformed token', () => 'not.a.jwt'],
		['expired token', expired],
		['wrong secret', () => jwt.sign({ sub: String(seller.id) }, 'not-the-secret', { expiresIn: 60 })],
		['wrong scheme', () => null, { authorization: 'Basic abc' }],
	];
	for (const [name, token, headers] of cases) {
		it(name, async () => {
			const before = await counts();
			const r = await post(token(), form(goodFields(), [{}, {}]), headers);
			expect(r.status, r.text).toBe(401);
			expect(r.body).toMatchObject({ error: 'unauthorized' });
			expect(await counts()).toEqual(before);
			expect(newFiles()).toEqual([]);
		});
	}
	it('401 wins over a bad body (no validation before auth)', async () => {
		const r = await post(null, form({}, []));
		expect(r.status).toBe(401);
	});
});

// ---- rollback ------------------------------------------------------------------------------------------------------

describe('T3.1 rollback on failure: 500 internal_error, no row, no hash, no job, no file, no stack trace', () => {
	function noLeak(r: Res) {
		expect(r.status).toBe(500);
		expect(r.type).toMatch(/application\/json/);
		expect(r.body.error).toBe('internal_error');
		expect(r.text).not.toMatch(/\bat .*\.(ts|js):\d+|node_modules|stack|ECONN|ENOTDIR|EEXIST|WRONGTYPE|violates/i);
	}
	async function nextId(): Promise<number> {
		const [s] = await sql<{ last_value: string; is_called: boolean }>('SELECT last_value, is_called FROM auctions_id_seq');
		return s!.is_called ? Number(s!.last_value) + 1 : Number(s!.last_value);
	}

	it('Redis step fails (key auction:{id} holds another type): everything made before it is undone, files included', async () => {
		const before = await counts();
		const id = await nextId();
		await redis.set(`auction:${id}`, 'poison');
		try {
			const r = await post(seller.token, form(goodFields(), [{}, { data: jpeg(), name: 'b.jpg', type: 'image/jpeg' }]));
			noLeak(r);
			expect(await counts()).toEqual(before);
			expect(await sql('SELECT 1 FROM auctions WHERE id=$1', [id])).toHaveLength(0);
			expect((await jobInfo(id)).exists).toBe(false);
			expect(await redis.type(`auction:${id}`)).toBe('none'); // the failed create cleaned its own key
			expect(newFiles()).toEqual([]);
		} finally {
			await redis.del(`auction:${id}`);
		}
		// and the system still works afterwards
		expect((await create(seller.token)).status).toBe(201);
	});

	it('disk step fails (uploads dir is not writable): no row, no hash, no job', async () => {
		const scratch = path.join(os.tmpdir(), `t31-badcwd-${run}`);
		mkdirSync(scratch, { recursive: true });
		writeFileSync(path.join(scratch, 'uploads'), 'a file where the uploads directory should be');
		const port = 4101;
		let out = '';
		const second = spawn(localBin('tsx'), [path.join(BACKEND_DIR, 'src/server.ts')], {
			cwd: scratch,
			env: { ...env, PORT: String(port) },
			shell: process.platform === 'win32',
			stdio: 'pipe',
		});
		second.stdout?.on('data', (d: Buffer) => (out += d.toString()));
		second.stderr?.on('data', (d: Buffer) => (out += d.toString()));
		try {
			await waitForHttp(`http://localhost:${port}/health`);
			const before = await counts();
			const id = await nextId();
			const r = await post(seller.token, form(goodFields(), [{}, {}]), {}, `http://localhost:${port}`);
			noLeak(r);
			expect(out).toMatch(/error|EEXIST|ENOTDIR/i); // the real cause is logged server-side only
			expect(await counts()).toEqual(before);
			expect(await redis.exists(`auction:${id}`)).toBe(0);
			expect((await jobInfo(id)).exists).toBe(false);
		} finally {
			stop(second);
			rmSync(scratch, { recursive: true, force: true });
		}
	});
});

// ---- own edge-case probes ------------------------------------------------------------------------------------------

describe('T3.1 extra probes (cases that could send the app the wrong way)', () => {
	it('token of a user that does not exist is 401, not a 500 foreign-key error', async () => {
		const ghost = jwt.sign({ sub: '2000000000' }, raw.JWT_SECRET!, { expiresIn: 600 });
		const before = await counts();
		const r = await post(ghost, form(goodFields(), [{}]));
		expect(r.status, r.text).toBe(401);
		expect(await counts()).toEqual(before);
		expect(newFiles()).toEqual([]);
	});

	it('10 simultaneous creates: 10 distinct auctions, hashes, jobs and files, none lost', async () => {
		const rs = await Promise.all(
			Array.from({ length: 10 }, (_, i) => create(i % 2 ? other.token : seller.token, goodFields({ title: `Parallel ${run} ${i}` }), [{}, { data: jpeg(), name: 'b.jpg', type: 'image/jpeg' }])),
		);
		expect(rs.map((r) => r.status)).toEqual(Array(10).fill(201));
		const ids = rs.map((r) => r.body.auction.id as number);
		expect(new Set(ids).size).toBe(10);
		const urls = rs.flatMap((r) => r.body.auction.images.map((i: any) => i.url));
		expect(new Set(urls).size).toBe(20);
		for (const [i, r] of rs.entries()) {
			expect(r.body.auction.seller.id).toBe(i % 2 ? other.id : seller.id);
			expect(await redis.hget(`auction:${ids[i]}`, 'status')).toBe('active');
			expect((await jobInfo(ids[i]!)).delayed).toBe(true);
		}
	});

	it('a field sent twice is a 400, not a 500', async () => {
		const fd = form(goodFields(), [{}]);
		fd.append('title', 'second title');
		const r = await post(seller.token, fd);
		expect(r.type).toMatch(/application\/json/);
		expect(r.status, r.text).toBeLessThan(500);
		if (r.status === 201) createdIds.add(r.body.auction.id);
	});

	it('JSON body instead of multipart: 400 naming images, not a crash', async () => {
		const r = await post(seller.token, JSON.stringify(goodFields()), { 'content-type': 'application/json' });
		expect(r.status, r.text).toBe(400);
		expect(r.body.details.images).toBeDefined();
	});

	it('garbage multipart body and a missing boundary are 400 JSON', async () => {
		const a = await post(seller.token, 'this is not multipart', { 'content-type': 'multipart/form-data; boundary=xyz' });
		expect(a.status, a.text).toBe(400);
		expect(a.body.error).toBe('validation_error');
		const b = await post(seller.token, 'whatever', { 'content-type': 'multipart/form-data' });
		expect(b.status, b.text).toBe(400);
		expect(b.type).toMatch(/application\/json/);
	});

	it('a body cut off mid-file is 400 JSON and leaves nothing behind', async () => {
		const before = await counts();
		const boundary = 'xBOUNDARYx';
		const head = `--${boundary}\r\nContent-Disposition: form-data; name="images"; filename="a.png"\r\nContent-Type: image/png\r\n\r\n`;
		const r = await post(seller.token, Buffer.concat([Buffer.from(head), png(500)]), { 'content-type': `multipart/form-data; boundary=${boundary}` });
		expect(r.status, r.text).toBe(400);
		expect(await counts()).toEqual(before);
		expect(newFiles()).toEqual([]);
	});

	it('NUL byte in title / description is a 400, not a Postgres 500', async () => {
		for (const field of ['title', 'description']) {
			const r = await post(seller.token, form(goodFields({ [field]: 'bad\u0000text' }), [{}]));
			expect(r.status, `${field}: ${r.text}`).toBe(400);
			expect(Object.keys(r.body.details)).toContain(field);
		}
	});

	it('title length counts characters (api.md "3-100"), not UTF-16 units: 60 emoji must be accepted', async () => {
		const title = '😀'.repeat(60); // 60 characters, 120 UTF-16 units
		const r = await create(seller.token, goodFields({ title }));
		expect(r.status, r.text).toBe(201);
	});

	it('endsAt with a non-UTC offset is the same instant, returned as UTC', async () => {
		const target = new Date(Date.now() + 2 * 3600_000);
		target.setMilliseconds(0);
		const offset = new Date(target.getTime() + 2 * 3600_000).toISOString().replace(/\.\d{3}Z$/, '+02:00');
		const r = await create(seller.token, goodFields({ endsAt: offset }));
		expect(r.status, r.text).toBe(201);
		expect(r.body.auction.endsAt).toBe(target.toISOString());
		expect(await redis.hget(`auction:${r.body.auction.id}`, 'ends_at')).toBe(String(target.getTime()));
	});

	it('largest allowed price (int32) is created and readable; larger is a 400', async () => {
		const r = await create(seller.token, goodFields({ startPrice: '2147483647' }));
		expect(r.status, r.text).toBe(201);
		expect(r.body.auction.currentPrice).toBe(2147483647);
		const big = await post(seller.token, form(goodFields({ startPrice: '2147483648' }), [{}]));
		expect(big.status).toBe(400);
	});

	it('GET /uploads/<unknown> is a JSON 404 and path traversal does not escape the uploads folder', async () => {
		const a = await get('/uploads/does-not-exist.png');
		expect(a.status).toBe(404);
		const b = await fetch(`${TEST_API_URL}/uploads/..%2f.env`);
		expect(b.status).toBe(404);
		const c = await fetch(`${TEST_API_URL}/uploads/%2e%2e/.env`);
		expect(c.status).toBe(404);
	});
});
