/* eslint-disable @typescript-eslint/no-explicit-any -- SQL rows are untyped in tests */
import path from 'node:path';
import { rmSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { Redis } from 'ioredis';
import pg from 'pg';
import { MAX_IMAGE_BYTES } from '@auction/shared';
import { BACKEND_DIR, readBackendEnv } from '../../helpers/env';

// T3.2 UI: /sell against the isolated test stack (backend :4100 on the *_TEST database, MIN_AUCTION_SECONDS from .env, 300).

const raw = readBackendEnv();
const run = Date.now().toString(36);
const PREFIX = `T32 ${run}`;
const PASSWORD = 'password123';
let n = 0;
let pool: pg.Pool;
let redis: Redis;
const sql = async <T = any>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];

test.beforeAll(() => {
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST });
	redis = new Redis(raw.REDIS_URL_TEST);
});

// Everything these tests created (auctions, hashes, jobs, files, users) is removed, so reruns start clean.
test.afterAll(async () => {
	try {
		const rows = await sql<{ id: number }>('SELECT id FROM auctions WHERE title LIKE $1', [`${PREFIX}%`]);
		const imgs = await sql<{ url: string }>('SELECT url FROM auction_images WHERE auction_id = ANY($1)', [rows.map((r) => r.id)]);
		for (const { id } of rows) {
			await redis.del(`auction:${id}`, `bull:auction-end:end-auction-${id}`);
			await redis.zrem('bull:auction-end:delayed', `end-auction-${id}`);
		}
		await sql('DELETE FROM auctions WHERE title LIKE $1', [`${PREFIX}%`]);
		await sql('DELETE FROM users WHERE email LIKE $1', [`t32-${run}-%`]);
		for (const { url } of imgs) rmSync(path.join(BACKEND_DIR, 'uploads', path.basename(url)), { force: true });
	} finally {
		await pool.end();
		redis.disconnect();
	}
});

// ---- helpers -------------------------------------------------------------------------------------------------------

const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const png = (name: string) => ({ name, mimeType: 'image/png', buffer: PNG_1X1 });
const jpg = (name: string) => ({ name, mimeType: 'image/jpeg', buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60)]) });

/** `YYYY-MM-DDTHH:mm` as a datetime-local input shows it in the given zone, `ms` from now. */
function localValue(msFromNow: number, timeZone: string): string {
	const parts = new Intl.DateTimeFormat('en-CA', {
		timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
	}).formatToParts(new Date(Date.now() + msFromNow));
	const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
	return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
// The browser runs in this zone for every test that does not set its own, so the helper and the page agree.
const TZ = 'Europe/Berlin';
test.use({ timezoneId: TZ });
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

async function signUp(page: Page): Promise<string> {
	const email = `t32-${run}-${++n}@example.com`;
	await page.goto('/register');
	await page.getByLabel('Name').fill(`Seller ${run} ${n}`);
	await page.getByLabel('Email').fill(email);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign up' }).click();
	await expect(page.getByRole('button', { name: 'Account menu' })).toBeVisible();
	return email;
}
async function openSell(page: Page) {
	await signUp(page);
	await page.goto('/sell');
	await expect(page.getByRole('heading', { name: 'Sell' })).toBeVisible();
}

interface FormValues {
	title?: string;
	description?: string;
	category?: string;
	startPrice?: string;
	minIncrement?: string;
	endsAt?: string;
	images?: Array<ReturnType<typeof png>>;
}
async function fill(page: Page, v: FormValues, tz = TZ) {
	await page.getByLabel('Title').fill(v.title ?? `${PREFIX} item ${++n}`);
	await page.getByLabel('Description').fill(v.description ?? 'A nice thing');
	await page.getByLabel('Category').selectOption(v.category ?? 'women');
	await page.getByLabel('Start price (€)').fill(v.startPrice ?? '12.50');
	await page.getByLabel('Minimum increment (€)').fill(v.minIncrement ?? '0.50');
	await page.getByLabel('Ends at').fill(v.endsAt ?? localValue(2 * HOUR, tz));
	const images = v.images ?? [png('one.png')];
	if (images.length > 0) await page.locator('#sell-images').setInputFiles(images);
}
const publish = (page: Page) => page.getByRole('button', { name: /Publish auction|Publishing/ });
const previews = (page: Page) => page.getByRole('list', { name: 'Selected images' }).locator('li');

/** Counts POST /auctions requests that leave the browser. */
function countPosts(page: Page): { count: () => number } {
	let c = 0;
	page.on('request', (r) => {
		if (r.method() === 'POST' && new URL(r.url()).pathname === '/auctions') c++;
	});
	return { count: () => c };
}

// ---- access --------------------------------------------------------------------------------------------------------

test.describe('access', () => {
	test('logged out /sell redirects to /login', async ({ page }) => {
		await page.goto('/sell');
		await expect(page).toHaveURL(/\/login/);
	});

	test('logged in: header "Sell now" reaches the form', async ({ page }) => {
		await signUp(page);
		await page.locator('header').getByRole('link', { name: 'Sell now' }).click();
		await expect(page).toHaveURL(/\/sell$/);
		await expect(page.getByLabel('Title')).toBeVisible();
		await expect(publish(page)).toBeEnabled();
	});
});

// ---- happy path ----------------------------------------------------------------------------------------------------

test.describe('create', () => {
	test('fill, add images, submit: lands on the new auction with the right data and a running countdown; shows in /auctions', async ({ page }) => {
		await openSell(page);
		const title = `${PREFIX} happy`;
		await fill(page, { title, description: 'Great condition', category: 'electronics', startPrice: '20', minIncrement: '1', endsAt: localValue(10 * MIN, TZ), images: [png('a.png'), jpg('b.jpg')] });
		await publish(page).click();

		await expect(page).toHaveURL(/\/auctions\/\d+$/);
		await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
		await expect(page.getByText('€20.00').first()).toBeVisible();
		await expect(page.getByText('Great condition')).toBeVisible();
		await expect(page.locator('.gallery__thumb')).toHaveCount(2);
		await expect(page.locator('.gallery__main img')).toHaveAttribute('src', /\/uploads\/[0-9a-f]{32}\.png$/);
		const name = await page.locator('header').getByRole('button', { name: 'Account menu' }).textContent();
		expect(name).toBeTruthy();
		await expect(page.locator('.seller-card, [class*="seller"]').first()).toContainText(`Seller ${run}`);

		const countdown = page.locator('.countdown time').first();
		await expect(countdown).toHaveText(/^(9m \d+s|10m \d+s)$/);
		const first = await countdown.textContent();
		await expect.poll(async () => countdown.textContent(), { timeout: 5000 }).not.toBe(first);

		const id = Number(new URL(page.url()).pathname.split('/').pop());
		const [row] = await sql('SELECT title, start_price, min_increment, category, status FROM auctions WHERE id=$1', [id]);
		expect(row).toMatchObject({ title, start_price: 2000, min_increment: 100, category: 'electronics', status: 'active' });

		await page.goto('/auctions');
		await expect(page.locator('.auction-card__title').first()).toHaveText(title);
	});
});

// ---- client checks -------------------------------------------------------------------------------------------------

test.describe('client checks block the request', () => {
	test('empty form shows an error under every required field', async ({ page }) => {
		await openSell(page);
		const posts = countPosts(page);
		await publish(page).click();
		await expect(page.locator('.field__error')).toHaveCount(6); // title, category, start, increment, ends at, images
		await expect(page).toHaveURL(/\/sell$/);
		expect(posts.count()).toBe(0);
	});

	const cases: Array<[string, FormValues, RegExp]> = [
		['short title', { title: 'ab' }, /Title must be 3-100/],
		['title with only spaces', { title: '    ' }, /Title must be 3-100/],
		['title over 100 characters', { title: 'x'.repeat(101) }, /Title must be 3-100/],
		['start price below the minimum', { startPrice: '0.99' }, /at least €1\.00/],
		['start price text', { startPrice: 'abc' }, /Enter a price/],
		['start price with three decimals', { startPrice: '1.005' }, /Enter a price/],
		['increment below the minimum', { minIncrement: '0.49' }, /at least €0\.50/],
		['end date in the past', { endsAt: localValue(-HOUR, TZ) }, /future/],
		['end date more than 14 days away', { endsAt: localValue(15 * DAY, TZ) }, /at most 14 days/],
		['description over 2000 characters', { description: 'd'.repeat(2001) }, /at most 2000/],
	];
	for (const [name, values, message] of cases) {
		test(name, async ({ page }) => {
			await openSell(page);
			const posts = countPosts(page);
			await fill(page, values);
			await publish(page).click();
			await expect(page.locator('.field__error').filter({ hasText: message })).toBeVisible();
			await page.waitForTimeout(300);
			expect(posts.count()).toBe(0);
			await expect(page).toHaveURL(/\/sell$/);
		});
	}

	test('wrong file type, file above 5 MB and a 6th file are refused with a message and no preview', async ({ page }) => {
		await openSell(page);
		const posts = countPosts(page);
		const files = page.locator('#sell-images');
		await files.setInputFiles([{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') }]);
		await expect(page.getByTestId('images-errors')).toContainText('notes.txt: only JPEG, PNG or WebP');
		await files.setInputFiles([{ name: 'huge.png', mimeType: 'image/png', buffer: Buffer.alloc(MAX_IMAGE_BYTES + 1, 1) }]);
		await expect(page.getByTestId('images-errors')).toContainText('huge.png: images must be at most 5 MB');
		await expect(previews(page)).toHaveCount(0);

		await files.setInputFiles([1, 2, 3, 4, 5].map((i) => png(`p${i}.png`)));
		await expect(previews(page)).toHaveCount(5);
		await files.setInputFiles([png('p6.png')]);
		await expect(page.getByTestId('images-errors')).toContainText('p6.png: you can add at most 5 images');
		await expect(previews(page)).toHaveCount(5);
		expect(posts.count()).toBe(0);
	});

	test('a file of exactly 5 MB is accepted as a preview', async ({ page }) => {
		await openSell(page);
		await page.locator('#sell-images').setInputFiles([{ name: 'edge.png', mimeType: 'image/png', buffer: Buffer.alloc(MAX_IMAGE_BYTES, 1) }]);
		await expect(previews(page)).toHaveCount(1);
		await expect(page.getByTestId('images-errors')).toHaveCount(0);
	});
});

// ---- images --------------------------------------------------------------------------------------------------------

test.describe('image list', () => {
	test('previews appear, the first is the Cover, remove works, removing the last one blocks submit', async ({ page }) => {
		await openSell(page);
		const posts = countPosts(page);
		await fill(page, { images: [png('first.png'), png('second.png'), png('third.png')] });
		await expect(previews(page)).toHaveCount(3);
		for (const li of await previews(page).all()) await expect(li.locator('img')).toBeVisible();
		await expect(page.locator('.previews__cover')).toHaveCount(1);
		await expect(previews(page).first()).toContainText('Cover');

		await page.getByRole('button', { name: 'Remove first.png' }).click();
		await expect(previews(page)).toHaveCount(2);
		await expect(previews(page).first().locator('img')).toHaveAttribute('alt', 'second.png');
		await expect(previews(page).first()).toContainText('Cover');

		await page.getByRole('button', { name: 'Remove second.png' }).click();
		await page.getByRole('button', { name: 'Remove third.png' }).click();
		await expect(previews(page)).toHaveCount(0);
		await publish(page).click();
		await expect(page.locator('.field__error').filter({ hasText: 'Add at least one image' })).toBeVisible();
		expect(posts.count()).toBe(0);
	});

	test('the same file can be picked again after removing it', async ({ page }) => {
		await openSell(page);
		await page.locator('#sell-images').setInputFiles([png('same.png')]);
		await page.getByRole('button', { name: 'Remove same.png' }).click();
		await page.locator('#sell-images').setInputFiles([png('same.png')]);
		await expect(previews(page)).toHaveCount(1);
	});
});

// ---- server errors, double click -----------------------------------------------------------------------------------

test.describe('server side', () => {
	test('a backend validation_error shows on the right field and typed values are kept', async ({ page }) => {
		await openSell(page);
		await page.route('**/auctions', async (route) => {
			if (route.request().method() !== 'POST') return route.fallback();
			await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'validation_error', details: { title: 'server says no', images: 'server dislikes the pictures' } }) });
		});
		const title = `${PREFIX} kept`;
		await fill(page, { title, description: 'keep me', startPrice: '33.30', minIncrement: '2' });
		await publish(page).click();
		await expect(page.locator('.field__error').filter({ hasText: 'server says no' })).toBeVisible();
		await expect(page.locator('.field__error').filter({ hasText: 'server dislikes the pictures' })).toBeVisible();
		await expect(page.getByLabel('Title')).toHaveValue(title);
		await expect(page.getByLabel('Description')).toHaveValue('keep me');
		await expect(page.getByLabel('Start price (€)')).toHaveValue('33.30');
		await expect(previews(page)).toHaveCount(1);
		await expect(publish(page)).toBeEnabled();
	});

	test('the real backend rejects an end below the minimum duration: error on "Ends at", values kept, nothing created', async ({ page }) => {
		await openSell(page);
		const title = `${PREFIX} tooSoon`;
		await fill(page, { title, endsAt: localValue(2 * MIN, TZ) }); // MIN_AUCTION_SECONDS is 300
		await publish(page).click();
		await expect(page.locator('.field__error').filter({ hasText: /at least 300 seconds/ })).toBeVisible();
		await expect(page.getByLabel('Title')).toHaveValue(title);
		await expect(page).toHaveURL(/\/sell$/);
		expect(await sql('SELECT 1 FROM auctions WHERE title=$1', [title])).toHaveLength(0);
	});

	test('an unexpected 500 shows a general message, keeps the form and can be retried', async ({ page }) => {
		await openSell(page);
		let fail = true;
		await page.route('**/auctions', async (route) => {
			if (route.request().method() !== 'POST' || !fail) return route.fallback();
			fail = false;
			await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'internal_error' }) });
		});
		const title = `${PREFIX} retry`;
		await fill(page, { title });
		await publish(page).click();
		await expect(page.getByRole('alert')).toContainText('Something went wrong');
		await expect(page.getByLabel('Title')).toHaveValue(title);
		await publish(page).click();
		await expect(page).toHaveURL(/\/auctions\/\d+$/);
	});

	test('a double click on submit creates exactly one auction', async ({ page }) => {
		await openSell(page);
		const posts = countPosts(page);
		await page.route('**/auctions', async (route) => {
			if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 600)); // keep the first request in flight
			await route.fallback();
		});
		const title = `${PREFIX} double`;
		await fill(page, { title });
		await publish(page).dblclick();
		await expect(page).toHaveURL(/\/auctions\/\d+$/);
		expect(posts.count()).toBe(1);
		expect(await sql('SELECT 1 FROM auctions WHERE title=$1', [title])).toHaveLength(1);
	});

	test('pressing Enter twice quickly in a text field also creates one auction', async ({ page }) => {
		await openSell(page);
		const posts = countPosts(page);
		await page.route('**/auctions', async (route) => {
			if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 600));
			await route.fallback();
		});
		const title = `${PREFIX} enter`;
		await fill(page, { title });
		await page.getByLabel('Minimum increment (€)').press('Enter');
		await page.getByLabel('Minimum increment (€)').press('Enter');
		await expect(page).toHaveURL(/\/auctions\/\d+$/);
		expect(posts.count()).toBe(1);
		expect(await sql('SELECT 1 FROM auctions WHERE title=$1', [title])).toHaveLength(1);
	});
});

// ---- money and time zones ------------------------------------------------------------------------------------------

test.describe('euro input and end time', () => {
	test('12.50 is sent as 1250 cents; "5" as 500; "0,75" style comma is not silently misread', async ({ page }) => {
		await openSell(page);
		const title = `${PREFIX} euros`;
		await fill(page, { title, startPrice: '12.50', minIncrement: '5' });
		await publish(page).click();
		await expect(page).toHaveURL(/\/auctions\/\d+$/);
		const [row] = await sql('SELECT start_price, min_increment, current_price FROM auctions WHERE title=$1', [title]);
		expect(row).toMatchObject({ start_price: 1250, min_increment: 500, current_price: 1250 });
		await expect(page.getByText('€12.50').first()).toBeVisible();
	});

	test('a decimal comma "12,50" either means 1250 cents or is refused; never another amount', async ({ page }) => {
		await openSell(page);
		const title = `${PREFIX} comma`;
		await fill(page, { title, startPrice: '12,50' });
		await publish(page).click();
		await page.waitForTimeout(1200);
		const rows = await sql('SELECT start_price FROM auctions WHERE title=$1', [title]);
		if (rows.length > 0) expect(rows[0].start_price).toBe(1250);
		else await expect(page.locator('.field__error')).not.toHaveCount(0);
	});

	for (const timezoneId of ['America/Los_Angeles', 'Asia/Kolkata', 'Pacific/Auckland']) {
		test.describe(`browser time zone ${timezoneId}`, () => {
			test.use({ timezoneId });
			test('the entered local end time is stored as the same instant', async ({ page }) => {
				await openSell(page);
				const title = `${PREFIX} tz ${timezoneId}`;
				const entered = localValue(3 * HOUR, timezoneId);
				const expected = Date.now() + 3 * HOUR;
				await fill(page, { title, endsAt: entered }, timezoneId);
				await publish(page).click();
				await expect(page).toHaveURL(/\/auctions\/\d+$/);
				const [row] = await sql('SELECT ends_at FROM auctions WHERE title=$1', [title]);
				// the input has minute precision, so allow one minute plus request time
				expect(Math.abs(new Date(row.ends_at).getTime() - expected)).toBeLessThan(2 * MIN);
				await expect(page.locator('.countdown time').first()).toHaveText(/^2h (5\d|4\d)m$/);
			});
		});
	}
});

// ---- phone width ---------------------------------------------------------------------------------------------------

test.describe('phone width', () => {
	test.use({ viewport: { width: 390, height: 844 } });
	test('form is usable and the page never scrolls sideways, also with errors and previews shown', async ({ page }) => {
		await openSell(page);
		const noSideScroll = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		await noSideScroll();
		await publish(page).click(); // all errors visible
		await noSideScroll();
		await fill(page, { title: `${PREFIX} phone ${'long '.repeat(15)}`.slice(0, 100), images: [1, 2, 3, 4, 5].map((i) => png(`a-very-long-file-name-number-${i}-for-wrapping.png`)) });
		await noSideScroll();
		for (const label of ['Title', 'Description', 'Category', 'Start price (€)', 'Minimum increment (€)', 'Ends at', 'Images']) {
			const box = await (label === 'Images' ? page.locator('#sell-images') : page.getByLabel(label)).boundingBox();
			expect(box && box.x >= 0 && box.x + box.width <= 390, `${label} fits in 390px`).toBe(true);
		}
		await publish(page).scrollIntoViewIfNeeded();
		await publish(page).click();
		await expect(page).toHaveURL(/\/auctions\/\d+$/);
		await noSideScroll();
	});
});
