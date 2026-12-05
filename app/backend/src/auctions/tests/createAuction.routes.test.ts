import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_IMAGE_BYTES } from '@auction/shared';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { createAuctionsRouter } from '../routes/auctions.routes';
import { FakeAuctionRepo, FakeCreateStack, FakeLiveStore } from './fakes';
import { UserNotFoundError } from '../../errors';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const SECRET = 'test-secret';
const MIN_SECONDS = 300;
const DAY = 24 * 3600_000;

const png = (extra = 16) =>
	Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(extra)]);
const jpeg = () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)]);
const webp = () => Buffer.concat([Buffer.from('RIFF'), Buffer.from([4, 0, 0, 0]), Buffer.from('WEBPVP8 ')]);

const iso = (offsetMs: number) => new Date(NOW.getTime() + offsetMs).toISOString();

type Fields = Record<string, string | undefined>;
const valid = (): Fields => ({
	title: 'Red jacket',
	description: 'Almost new',
	category: 'women',
	startPrice: '500',
	minIncrement: '50',
	endsAt: iso(DAY),
});

function setup() {
	const stack = new FakeCreateStack();
	const app = createApp({
		corsOrigin: 'http://localhost:5173',
		uploadsDir: '.',
		health: async () => ({ postgres: true, redis: true }),
		routes: [
			[
				'/auctions',
				createAuctionsRouter({
					repo: new FakeAuctionRepo(),
					live: new FakeLiveStore(),
					now: () => NOW,
					create: {
						jwtSecret: SECRET,
						minAuctionSeconds: MIN_SECONDS,
						creator: { writer: stack, live: stack, jobs: stack, files: stack, now: () => NOW },
					},
				}),
			],
		],
	});
	return { stack, app };
}

interface Part {
	data: Buffer;
	filename?: string;
	contentType?: string;
	field?: string;
}

/** Sends a multipart create. Pass `files: []` for none, `token: null` for no header. */
function post(
	app: ReturnType<typeof setup>['app'],
	opts: { fields?: Fields; files?: Part[]; token?: string | null } = {},
) {
	const fields = opts.fields ?? valid();
	const files = opts.files ?? [{ data: png(), filename: 'a.png', contentType: 'image/png' }];
	const token = opts.token === undefined ? signToken(7, SECRET) : opts.token;
	let req = request(app).post('/auctions');
	if (token !== null) req = req.set('Authorization', `Bearer ${token}`);
	for (const [k, v] of Object.entries(fields)) if (v !== undefined) req = req.field(k, v);
	for (const f of files) {
		req = req.attach(f.field ?? 'images', f.data, {
			filename: f.filename ?? 'a.png',
			contentType: f.contentType ?? 'image/png',
		});
	}
	return req;
}

/** A valid png of exactly `bytes` bytes. */
const pngOfSize = (bytes: number) => png(bytes - 8);

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
	errorLog = vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => errorLog.mockRestore());

describe('POST /auctions: success', () => {
	it('creates the auction and answers 201 with the detail shape, bidCount 0 and leaderId null', async () => {
		const { app, stack } = setup();
		const res = await post(app);
		expect(res.status).toBe(201);
		const a = res.body.auction;
		expect(a).toMatchObject({
			title: 'Red jacket',
			description: 'Almost new',
			category: 'women',
			status: 'active',
			startPrice: 500,
			minIncrement: 50,
			currentPrice: 500,
			bidCount: 0,
			leaderId: null,
			winner: null,
			finalPrice: null,
			endsAt: iso(DAY),
			serverTime: NOW.toISOString(),
		});
		expect(a.images).toHaveLength(1);
		expect(a.seller.id).toBeDefined();
		expect(stack.rows).toHaveLength(1);
	});

	it('takes the seller from the token, never from the body', async () => {
		const { app, stack } = setup();
		const inserted: number[] = [];
		const begin = stack.begin.bind(stack);
		stack.begin = async () => {
			const tx = await begin();
			const insert = tx.insertAuction;
			tx.insertAuction = async (a) => {
				inserted.push(a.sellerId);
				return insert(a);
			};
			return tx;
		};
		const res = await post(app, { fields: { ...valid(), sellerId: '999', seller_id: '999' } });
		expect(res.status).toBe(201);
		expect(inserted).toEqual([7]);
		expect(stack.hashes.get(1)!.seller_id).toBe('7');
	});

	it('trims title and description', async () => {
		const { app } = setup();
		const res = await post(app, { fields: { ...valid(), title: '  Red jacket  ', description: '  hi  ' } });
		expect(res.body.auction).toMatchObject({ title: 'Red jacket', description: 'hi' });
	});

	it.each([1, 5])('accepts %i image(s) and keeps the upload order as position 0..n-1', async (n) => {
		const { app, stack } = setup();
		const files = Array.from({ length: n }, (_, i) => ({ data: png(16 + i), filename: `p${i}.png` }));
		const res = await post(app, { files });
		expect(res.status).toBe(201);
		expect(res.body.auction.images.map((i: { position: number }) => i.position)).toEqual([...Array(n).keys()]);
		// File i holds the bytes of upload i, so position 0 really is the first upload.
		const stored = [...stack.files.values()];
		stored.forEach((buf, i) => expect(buf.length).toBe(8 + 16 + i));
		for (const img of res.body.auction.images) expect(img.url).toMatch(/^\/uploads\/[0-9a-f]{32}\.png$/);
	});

	it('accepts jpeg, png and webp and names the file by its real type, not the client file name', async () => {
		const { app, stack } = setup();
		const res = await post(app, {
			files: [
				{ data: jpeg(), filename: '../../evil.exe', contentType: 'application/x-msdownload' },
				{ data: png(), filename: 'cat.webp', contentType: 'image/webp' },
				{ data: webp(), filename: 'x', contentType: 'text/plain' },
			],
		});
		expect(res.status).toBe(201);
		const urls: string[] = res.body.auction.images.map((i: { url: string }) => i.url);
		expect(urls[0]).toMatch(/\.jpg$/);
		expect(urls[1]).toMatch(/\.png$/);
		expect(urls[2]).toMatch(/\.webp$/);
		for (const name of stack.files.keys()) expect(name).not.toMatch(/evil|cat/);
	});

	it('accepts a file of exactly 5 MB', async () => {
		const { app } = setup();
		const res = await post(app, { files: [{ data: pngOfSize(MAX_IMAGE_BYTES) }] });
		expect(res.status).toBe(201);
	});
});

describe('POST /auctions: auth', () => {
	it.each([
		['missing token', null],
		['malformed token', 'not.a.jwt'],
		['wrong secret', signToken(7, 'other-secret')],
	])('%s gives 401 before anything is read or written', async (_name, token) => {
		const { app, stack } = setup();
		// An invalid body and a bad file prove that auth runs first: validation would otherwise answer 400.
		const res = await post(app, {
			token,
			fields: {},
			files: [{ data: Buffer.from('not an image'), filename: 'a.png' }],
		});
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(stack.calls).toEqual([]);
		expect(stack.files.size).toBe(0);
	});
});

describe('POST /auctions: field validation', () => {
	const cases: Array<[string, Fields, string]> = [
		['title too short (2)', { title: 'ab' }, 'title'],
		['title blank after trim', { title: '   ' }, 'title'],
		['title too long (101)', { title: 'x'.repeat(101) }, 'title'],
		['title missing', { title: undefined }, 'title'],
		['title with NUL', { title: 'ab\u0000c' }, 'title'],
		['description too long (2001)', { description: 'x'.repeat(2001) }, 'description'],
		['description with NUL', { description: 'a\u0000b' }, 'description'],
		['category not in enum', { category: 'shoes' }, 'category'],
		['category missing', { category: undefined }, 'category'],
		['category wrong case', { category: 'Women' }, 'category'],
		['startPrice below minimum (99)', { startPrice: '99' }, 'startPrice'],
		['startPrice decimal', { startPrice: '12.5' }, 'startPrice'],
		['startPrice exponent', { startPrice: '1e3' }, 'startPrice'],
		['startPrice empty', { startPrice: '' }, 'startPrice'],
		['startPrice text', { startPrice: 'abc' }, 'startPrice'],
		['startPrice negative', { startPrice: '-100' }, 'startPrice'],
		['startPrice with spaces', { startPrice: ' 500 ' }, 'startPrice'],
		['startPrice above int32', { startPrice: '2147483648' }, 'startPrice'],
		['startPrice missing', { startPrice: undefined }, 'startPrice'],
		['minIncrement below minimum (49)', { minIncrement: '49' }, 'minIncrement'],
		['minIncrement decimal', { minIncrement: '50.0' }, 'minIncrement'],
		['minIncrement exponent', { minIncrement: '1e2' }, 'minIncrement'],
		['minIncrement empty', { minIncrement: '' }, 'minIncrement'],
		['minIncrement text', { minIncrement: 'fifty' }, 'minIncrement'],
		['minIncrement missing', { minIncrement: undefined }, 'minIncrement'],
		['endsAt missing', { endsAt: undefined }, 'endsAt'],
		['endsAt not a date', { endsAt: 'tomorrow' }, 'endsAt'],
		['endsAt empty', { endsAt: '' }, 'endsAt'],
		['endsAt date only', { endsAt: '2026-12-05' }, 'endsAt'],
		['endsAt impossible date', { endsAt: '2026-02-31T10:00:00.000Z' }, 'endsAt'],
		['endsAt epoch number', { endsAt: String(NOW.getTime() + DAY) }, 'endsAt'],
		['endsAt one ms inside the minimum', { endsAt: iso(MIN_SECONDS * 1000 - 1) }, 'endsAt'],
		['endsAt in the past', { endsAt: iso(-1000) }, 'endsAt'],
		['endsAt one ms past 14 days', { endsAt: iso(14 * DAY + 1) }, 'endsAt'],
	];

	it.each(cases)('rejects %s with 400 validation_error naming the field', async (_name, override, field) => {
		const { app, stack } = setup();
		const res = await post(app, { fields: { ...valid(), ...override } });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
		expect(res.body.details).toHaveProperty(field);
		expect(stack.calls).toEqual([]); // nothing was started
		expect(stack.files.size).toBe(0);
	});

	it.each<[string, Fields]>([
		['title of exactly 3', { title: 'abc' }],
		['title of exactly 100', { title: 'x'.repeat(100) }],
		['title of 3 after trimming', { title: '  abc  ' }],
		['empty description', { description: '' }],
		['missing description', { description: undefined }],
		['description of exactly 2000', { description: 'x'.repeat(2000) }],
		['startPrice exactly 100', { startPrice: '100' }],
		['minIncrement exactly 50', { minIncrement: '50' }],
		['endsAt exactly now + MIN_AUCTION_SECONDS', { endsAt: iso(MIN_SECONDS * 1000) }],
		['endsAt exactly now + 14 days', { endsAt: iso(14 * DAY) }],
		['endsAt with an offset instead of Z', { endsAt: '2026-12-02T14:00:00+02:00' }],
		['every category', { category: 'sports' }],
	])('accepts %s', async (_name, override) => {
		const { app } = setup();
		const res = await post(app, { fields: { ...valid(), ...override } });
		expect(res.status, JSON.stringify(res.body)).toBe(201);
	});

	it('reports every bad field at once', async () => {
		const { app } = setup();
		const res = await post(app, { fields: { ...valid(), title: 'a', startPrice: '1' }, files: [] });
		expect(Object.keys(res.body.details).sort()).toEqual(['images', 'startPrice', 'title']);
	});

	it('uses the configured MIN_AUCTION_SECONDS, not a hardcoded 300', async () => {
		const stack = new FakeCreateStack();
		const app = createApp({
			corsOrigin: 'http://localhost:5173',
			uploadsDir: '.',
			health: async () => ({ postgres: true, redis: true }),
			routes: [
				[
					'/auctions',
					createAuctionsRouter({
						repo: new FakeAuctionRepo(),
						live: new FakeLiveStore(),
						now: () => NOW,
						create: {
							jwtSecret: SECRET,
							minAuctionSeconds: 5,
							creator: { writer: stack, live: stack, jobs: stack, files: stack, now: () => NOW },
						},
					}),
				],
			],
		});
		expect((await post(app, { fields: { ...valid(), endsAt: iso(5000) } })).status).toBe(201);
		expect((await post(app, { fields: { ...valid(), endsAt: iso(4999) } })).status).toBe(400);
	});
});

describe('POST /auctions: file validation', () => {
	const expectImagesError = async (res: request.Response) => {
		expect(res.status).toBe(400);
		expect(res.type).toBe('application/json'); // never multer's default HTML error page
		expect(res.body.error).toBe('validation_error');
		expect(res.body.details).toHaveProperty('images');
	};

	it('rejects 0 files', async () => {
		const { app, stack } = setup();
		await expectImagesError(await post(app, { files: [] }));
		expect(stack.calls).toEqual([]);
	});

	it('rejects 6 files and writes nothing', async () => {
		const { app, stack } = setup();
		await expectImagesError(await post(app, { files: Array.from({ length: 6 }, () => ({ data: png() })) }));
		expect(stack.calls).toEqual([]);
		expect(stack.files.size).toBe(0);
	});

	it('rejects a file one byte over 5 MB', async () => {
		const { app, stack } = setup();
		await expectImagesError(await post(app, { files: [{ data: pngOfSize(MAX_IMAGE_BYTES + 1) }] }));
		expect(stack.calls).toEqual([]);
	});

	it('rejects an unexpected file field name', async () => {
		const { app, stack } = setup();
		await expectImagesError(await post(app, { files: [{ data: png(), field: 'photos' }] }));
		expect(stack.calls).toEqual([]);
	});

	it('rejects a text file named a.png even with an image mimetype (spoofing)', async () => {
		const { app } = setup();
		await expectImagesError(
			await post(app, { files: [{ data: Buffer.from('just text'), filename: 'a.png', contentType: 'image/png' }] }),
		);
	});

	it('rejects a renamed .exe', async () => {
		const { app } = setup();
		const exe = Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);
		await expectImagesError(await post(app, { files: [{ data: exe, filename: 'photo.jpg', contentType: 'image/jpeg' }] }));
	});

	it('rejects an empty file and a gif', async () => {
		const { app } = setup();
		await expectImagesError(await post(app, { files: [{ data: Buffer.alloc(0) }] }));
		await expectImagesError(
			await post(app, { files: [{ data: Buffer.from('GIF89a......'), contentType: 'image/gif', filename: 'a.gif' }] }),
		);
	});

	it('writes no file at all when only the last of several files is bad', async () => {
		const { app, stack } = setup();
		const res = await post(app, { files: [{ data: png() }, { data: png() }, { data: Buffer.from('nope') }] });
		await expectImagesError(res);
		expect(stack.files.size).toBe(0);
		expect(stack.calls).toEqual([]);
		expect(res.body.details.images).toMatch(/3/); // names the offending file
	});

	it('does not write files when a field is invalid, even if every file is fine', async () => {
		const { app, stack } = setup();
		const res = await post(app, { fields: { ...valid(), startPrice: '5' } });
		expect(res.status).toBe(400);
		expect(stack.files.size).toBe(0);
	});

	it('answers 400 JSON (not 500 or HTML) for a body that is not multipart', async () => {
		const { app } = setup();
		const res = await request(app)
			.post('/auctions')
			.set('Authorization', `Bearer ${signToken(7, SECRET)}`)
			.send({ title: 'x' });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
	});

	it('answers 400 JSON for a truncated multipart body', async () => {
		const { app } = setup();
		const res = await request(app)
			.post('/auctions')
			.set('Authorization', `Bearer ${signToken(7, SECRET)}`)
			.set('Content-Type', 'multipart/form-data; boundary=xyz')
			.send('--xyz\r\nContent-Disposition: form-data; name="title"\r\n\r\nabc');
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
	});

	it('answers 400 JSON when there are too many text fields', async () => {
		const { app } = setup();
		const fields: Fields = { ...valid() };
		for (let i = 0; i < 30; i++) fields[`extra${i}`] = 'x';
		const res = await post(app, { fields });
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
	});
});

describe('POST /auctions: token of a user that does not exist', () => {
	it('gives 401 unauthorized, not 500, and leaves nothing behind', async () => {
		const { app, stack } = setup();
		stack.failAt = 'insertAuction';
		stack.failError = new UserNotFoundError();
		const res = await post(app, { token: signToken(2_000_000_000, SECRET) });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(stack.rows).toHaveLength(0);
		expect(stack.hashes.size).toBe(0);
		expect(stack.jobs.size).toBe(0);
		expect(stack.files.size).toBe(0);
	});
});

describe('POST /auctions: failures', () => {
	it.each(['begin', 'insertAuction', 'insertImages', 'saveFile', 'redis', 'job', 'readBack', 'commit'] as const)(
		'a failure at %s gives 500 internal_error with no stack trace and leaves nothing behind',
		async (step) => {
			const { app, stack } = setup();
			stack.failAt = step;
			const res = await post(app);
			expect(res.status).toBe(500);
			expect(res.body).toEqual({ error: 'internal_error', message: 'Something went wrong' });
			expect(JSON.stringify(res.body)).not.toMatch(/forced failure|\bat \w/);
			expect(stack.rows).toHaveLength(0);
			expect(stack.hashes.size).toBe(0);
			expect(stack.jobs.size).toBe(0);
			expect(stack.files.size).toBe(0);
		},
	);
});
