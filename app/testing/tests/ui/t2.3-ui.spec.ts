/* eslint-disable @typescript-eslint/no-explicit-any -- JSON bodies and SQL rows are untyped in tests */
import { expect, test, type Page } from '@playwright/test';
import { Redis } from 'ioredis';
import pg from 'pg';
import { CATEGORIES } from '@auction/shared';
import { readBackendEnv, TEST_API_URL, testBackendEnv } from '../../helpers/env';
import { runBackendScript } from '../../helpers/proc';

// T2.3 UI: /auctions and /auctions/:id against the isolated test stack (seeded TEST database).

const raw = readBackendEnv();
let pool: pg.Pool;
let redis: Redis;

test.beforeAll(async () => {
	const seed = runBackendScript('seed', [], testBackendEnv());
	expect(seed.code, seed.out).toBe(0);
	pool = new pg.Pool({ connectionString: raw.DATABASE_URL_TEST });
	redis = new Redis(raw.REDIS_URL_TEST);
});
test.afterAll(async () => {
	await pool.end();
	redis.disconnect();
});

const sql = async <T = any>(text: string, params: unknown[] = []) => (await pool.query(text, params)).rows as T[];
const cards = (page: Page) => page.locator('.auction-grid__item:not([data-testid="auction-skeleton"])');
const query = (page: Page) => new URL(page.url()).searchParams;

function parseRemaining(text: string): number | null {
	const t = text.trim();
	if (t === 'Ended') return 0;
	let m = /^(\d+)d (\d+)h$/.exec(t);
	if (m) return (Number(m[1]) * 24 + Number(m[2])) * 3600_000;
	m = /^(\d+)h (\d+)m$/.exec(t);
	if (m) return (Number(m[1]) * 60 + Number(m[2])) * 60_000;
	m = /^(\d+)m (\d+)s$/.exec(t);
	if (m) return (Number(m[1]) * 60 + Number(m[2])) * 1000;
	m = /^(\d+)s$/.exec(t);
	return m ? Number(m[1]) * 1000 : null;
}

test.describe('list /auctions', () => {
	test('cards show image, title, price, bids, countdown; ended/unsold show badges', async ({ page }) => {
		await page.goto('/auctions');
		await expect(cards(page)).toHaveCount(20);
		const first = cards(page).first();
		await expect(first.locator('img')).toBeVisible();
		await expect(first.locator('.auction-card__title')).not.toBeEmpty();
		await expect(first.locator('.auction-card__price')).toContainText('€');
		await expect(first.locator('.auction-card__meta')).toContainText(/bids?/);
		await expect(first.locator('.countdown')).toBeVisible();
		await page.goto('/auctions?status=ended');
		await expect(cards(page).first().locator('.badge')).toHaveText('Sold');
		await page.goto('/auctions?status=unsold');
		await expect(cards(page).first().locator('.badge')).toHaveText('Unsold');
	});

	test('each filter and sort changes URL and results; reload/back/forward restore the view', async ({ page }) => {
		await page.goto('/auctions');
		// CEO decision: no category select in the filter panel; categories come from the header row.
		await page.getByRole('navigation', { name: 'Categories' }).locator('a[href="/auctions?category=men"]').click();
		await expect(page).toHaveURL(/category=men/);
		await expect(page.getByRole('button', { name: 'Clear category "Men"' })).toBeVisible();
		const [{ n }] = await sql("SELECT count(*)::int n FROM auctions WHERE category='men' AND status='active'");
		await expect(cards(page)).toHaveCount(Math.min(20, n));
		await page.getByLabel('Status').selectOption('ended');
		await expect(page).toHaveURL(/status=ended/);
		await expect(page).not.toHaveURL(/sort=/); // price_asc is the default for ended, so it stays out of the URL
		await page.getByLabel('Sort by').selectOption('price_desc');
		await expect(page).toHaveURL(/sort=price_desc/);
		const prices = await page.locator('.auction-card__price').allTextContents();
		const nums = prices.map((p) => Number(p.replace(/[^\d.]/g, '')));
		expect(nums).toEqual([...nums].sort((a, b) => b - a));
		const url = page.url();
		await page.reload();
		expect(page.url()).toBe(url);
		await page.goBack();
		expect(query(page).get('sort')).toBeNull();
		await page.goForward();
		expect(query(page).get('sort')).toBe('price_desc');
		await page.goto(url);
		await expect(page.getByRole('button', { name: 'Clear category "Men"' })).toBeVisible();
		await expect(page.getByLabel('Status')).toHaveValue('ended');
		await expect(page.getByLabel('Sort by')).toHaveValue('price_desc');
	});

	test('price inputs are euros and send cents; comma decimal works; boundaries inclusive', async ({ page }) => {
		await page.goto('/auctions');
		const reqs: string[] = [];
		page.on('request', (r) => r.url().includes('/auctions?') && reqs.push(r.url()));
		await page.getByLabel('Min price (€)').fill('12,50');
		await page.getByLabel('Min price (€)').press('Enter');
		await expect(page).toHaveURL(/minPrice=1250/);
		await page.getByLabel('Max price (€)').fill('100.5');
		await page.getByLabel('Max price (€)').blur();
		await expect(page).toHaveURL(/maxPrice=10050/);
		expect(reqs.some((u) => u.includes('minPrice=1250') && u.includes('maxPrice=10050'))).toBe(true);
		const [{ n }] = await sql("SELECT count(*)::int n FROM auctions WHERE status='active' AND current_price BETWEEN 1250 AND 10050");
		await expect(cards(page)).toHaveCount(Math.min(20, n));
		await page.getByLabel('Max price (€)').fill('abc');
		await page.getByLabel('Max price (€)').blur();
		await expect(page.getByLabel('Max price (€)')).toHaveValue('100.50');
	});

	test('min price above max price shows a helpful state, not a broken page', async ({ page }) => {
		await page.goto('/auctions?minPrice=50000&maxPrice=1000');
		// api.md: the API answers 400; the UI must not leave the user at a raw error with no hint of the cause.
		await expect(page.locator('.state')).toBeVisible();
		const text = (await page.locator('.state').innerText()).toLowerCase();
		expect(text, `shown: ${text}`).toMatch(/price|min|max|no auctions/);
	});

	test('invalid URL values fall back to defaults and are never sent to the API', async ({ page }) => {
		const bad: string[] = [];
		page.on('response', (r) => r.url().includes('/auctions?') && r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
		await page.goto('/auctions?category=cars&status=zzz&sort=cheap&minPrice=-5&maxPrice=abc&page=0');
		await expect(cards(page)).toHaveCount(20);
		expect(bad).toEqual([]);
		await expect(page.getByRole('button', { name: /Clear category/ })).toHaveCount(0);
		await expect(page.getByLabel('Status')).toHaveValue('active');
	});

	test('page change works and filter change resets the page', async ({ page }) => {
		await page.goto('/auctions');
		await page.getByRole('button', { name: 'Next' }).click();
		await expect(page).toHaveURL(/page=2/);
		await expect(page.getByText('Page 2 of 2')).toBeVisible();
		await page.getByLabel('Sort by').selectOption('price_asc');
		await expect(page).not.toHaveURL(/page=/);
	});

	test('page beyond the last page: user can get back', async ({ page }) => {
		await page.goto('/auctions?page=50');
		await expect(page.locator('.state')).toBeVisible();
		await expect(page.getByRole('navigation', { name: 'Pagination' }), 'BUG candidate: empty state with no way back').toBeVisible();
	});

	test('empty state and error state', async ({ page }) => {
		await page.goto('/auctions?q=zzzzqqqq');
		await expect(page.getByText('No auctions match')).toBeVisible();
		await page.route(`${TEST_API_URL}/auctions?**`, (r) => r.abort());
		await page.goto('/auctions?category=kids');
		await expect(page.getByRole('alert')).toBeVisible();
		await page.unroute(`${TEST_API_URL}/auctions?**`);
		await page.getByRole('button', { name: 'Retry' }).click();
		await expect(cards(page).first()).toBeVisible();
	});

	test('header search and category links drive the grid; ending soon via sort', async ({ page }) => {
		await page.goto('/');
		const [t] = await sql("SELECT title FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		await page.getByLabel('Search auctions').fill(t.title.toUpperCase().slice(0, 6));
		await expect(page).toHaveURL(/\/auctions\?q=/);
		await expect(cards(page).first()).toBeVisible();
		for (const c of CATEGORIES) {
			await page.goto('/');
			await page.getByRole('navigation', { name: 'Categories' }).locator(`a[href="/auctions?category=${c}"]`).click();
			const [{ n }] = await sql("SELECT count(*)::int n FROM auctions WHERE category=$1 AND status='active'", [c]);
			await expect(page).toHaveURL(new RegExp(`category=${c}`));
			await expect(cards(page)).toHaveCount(Math.min(20, n));
		}
		// CEO decision: no separate "ending soon" link; the sort select reaches it.
		await page.goto('/auctions');
		await page.getByLabel('Sort by').selectOption('ending_soon');
		await expect(page).toHaveURL(/sort=ending_soon/);
	});

	test('search keeps other filters, trims blanks and special characters do not break the page', async ({ page }) => {
		await page.goto('/auctions?category=men&sort=price_desc');
		await page.getByLabel('Search auctions').fill('  %_\\  ');
		await page.getByLabel('Search auctions').press('Enter');
		await expect(page).toHaveURL(/category=men/);
		await expect(page).toHaveURL(/sort=price_desc/);
		await expect(page.getByRole('alert')).toHaveCount(0);
		await page.getByLabel('Search auctions').fill('<script>alert(1)</script>');
		await page.getByLabel('Search auctions').press('Enter');
		await expect(page.getByRole('alert')).toHaveCount(0);
	});
});

test.describe('detail /auctions/:id', () => {
	test('active: gallery switches by mouse and keyboard; bid panel disabled and silent; seller link', async ({ page }) => {
		const [a] = await sql("SELECT a.id, a.seller_id FROM auctions a WHERE status='active' AND (SELECT count(*) FROM auction_images WHERE auction_id=a.id) > 1 ORDER BY id LIMIT 1");
		const writes: string[] = [];
		page.on('request', (r) => r.method() !== 'GET' && writes.push(`${r.method()} ${r.url()}`));
		await page.goto(`/auctions/${a.id}`);
		const thumbs = page.locator('.gallery__thumb');
		await expect(thumbs.first()).toBeVisible();
		const main = page.locator('.gallery__main img');
		const src0 = await main.getAttribute('src');
		await thumbs.nth(1).click();
		const src1 = await main.getAttribute('src');
		expect(src1).not.toBe(src0);
		await thumbs.nth(0).focus();
		await page.keyboard.press('Enter');
		expect(await main.getAttribute('src')).toBe(src0);
		await thumbs.nth(1).focus();
		await page.keyboard.press('Space');
		expect(await main.getAttribute('src')).toBe(src1);
		const bid = page.getByRole('button', { name: 'Place bid' });
		await expect(bid).toBeDisabled();
		await bid.click({ force: true }).catch(() => undefined);
		expect(writes).toEqual([]);
		await expect(page.getByRole('link', { name: /.+/ }).filter({ has: page.locator(`[href="/users/${a.seller_id}"]`) }).or(page.locator(`a[href="/users/${a.seller_id}"]`)).first()).toBeVisible();
		expect(await page.locator('.seller-card a').getAttribute('href')).toBe(`/users/${a.seller_id}`);
	});

	test('ended shows winner and final price; unsold shows note; bids list and pagination', async ({ page }) => {
		const [e] = await sql("SELECT id, final_price FROM auctions WHERE status='ended' ORDER BY id LIMIT 1");
		await page.goto(`/auctions/${e.id}`);
		await expect(page.getByText('Winner', { exact: true })).toBeVisible();
		await expect(page.getByText('Final price', { exact: true })).toBeVisible();
		await expect(page.locator('.countdown')).toHaveCount(0);
		const [u] = await sql("SELECT id FROM auctions WHERE status='unsold' ORDER BY id LIMIT 1");
		await page.goto(`/auctions/${u.id}`);
		await expect(page.getByText('No bids, unsold')).toBeVisible();
		await expect(page.getByText('No bids yet')).toBeVisible();
		await expect(page.getByText('Winner', { exact: true })).toHaveCount(0);
		const [m] = await sql('SELECT auction_id, count(*)::int n FROM bids GROUP BY auction_id ORDER BY n DESC LIMIT 1');
		await page.goto(`/auctions/${m.auction_id}`);
		await expect(page.locator('.bid-list li')).toHaveCount(Math.min(20, m.n));
		if (m.n > 20) {
			await page.locator('.bid-history').getByRole('button', { name: 'Next' }).click();
			await expect(page.locator('.bid-list li')).toHaveCount(Math.min(20, m.n - 20));
		}
	});

	test('unknown, zero, text and padded ids show the not-found state', async ({ page }) => {
		for (const id of ['999999', '0', 'abc', '-1', '1.5']) {
			await page.goto(`/auctions/${id}`);
			await expect(page.getByRole('heading', { name: 'Auction not found' }), id).toBeVisible();
		}
	});

	test('server error on detail is not shown as not-found', async ({ page }) => {
		await page.route(`${TEST_API_URL}/auctions/1`, (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal_error"}' }));
		await page.goto('/auctions/1');
		await expect(page.getByRole('alert')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Auction not found' })).toHaveCount(0);
	});

	test('XSS in title/description renders as text', async ({ page }) => {
		const [a] = await sql("SELECT id, title, description FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		await sql('UPDATE auctions SET title=$2, description=$3 WHERE id=$1', [a.id, '<img src=x onerror=window.__x=1>', '<script>window.__x=1</script>']);
		try {
			await page.goto(`/auctions/${a.id}`);
			await expect(page.getByRole('heading', { level: 1 })).toHaveText('<img src=x onerror=window.__x=1>');
			expect(await page.evaluate(() => (window as any).__x)).toBeUndefined();
		} finally {
			await sql('UPDATE auctions SET title=$2, description=$3 WHERE id=$1', [a.id, a.title, a.description]);
		}
	});
});

test.describe('countdown with a shifted browser clock', () => {
	for (const shiftMin of [5, -5]) {
		const sign = shiftMin > 0 ? '+' : '';
		async function withEnd30min<T>(fn: (id: number, endsAt: number) => Promise<T>): Promise<T> {
			// First card of the default (newest) list; its end is moved to now+30 min so the display has minute/second precision.
			const [a] = await sql("SELECT id FROM auctions WHERE status='active' ORDER BY created_at DESC, id DESC LIMIT 1");
			const key = `auction:${a.id}`;
			const orig = await redis.hgetall(key);
			const endsAt = Date.now() + 30 * 60_000;
			await redis.hset(key, 'ends_at', String(endsAt));
			try {
				return await fn(a.id, endsAt);
			} finally {
				await redis.hset(key, orig);
			}
		}

		test(`detail countdown matches server endsAt with browser ${sign}${shiftMin} min`, async ({ page }) => {
			await withEnd30min(async (id, endsAt) => {
				await page.clock.setFixedTime(new Date(Date.now() + shiftMin * 60_000));
				await page.goto(`/auctions/${id}`);
				const text = await page.locator('.auction-info .countdown time').first().innerText();
				const shown = parseRemaining(text);
				expect(shown, text).not.toBeNull();
				expect(Math.abs(shown! - (endsAt - Date.now())), `shown ${text}, real remaining ~30m`).toBeLessThan(90_000);
			});
		});

		test(`list card countdown matches server endsAt with browser ${sign}${shiftMin} min`, async ({ page }) => {
			await withEnd30min(async (id, endsAt) => {
				await page.clock.setFixedTime(new Date(Date.now() + shiftMin * 60_000));
				await page.goto('/auctions');
				const card = page.locator('.auction-grid__item', { has: page.locator(`a[href="/auctions/${id}"]`) });
				const shown = parseRemaining(await card.locator('.countdown time').innerText());
				expect(shown).not.toBeNull();
				expect(Math.abs(shown! - (endsAt - Date.now())), 'BUG: list page never syncs the server clock').toBeLessThan(90_000);
			});
		});
	}

	test('stops at zero and never goes negative', async ({ page }) => {
		const [a] = await sql("SELECT id FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		const key = `auction:${a.id}`;
		const orig = await redis.hgetall(key);
		try {
			await redis.hset(key, 'ends_at', String(Date.now() + 4000));
			await page.goto(`/auctions/${a.id}`);
			const t = page.locator('.auction-info .countdown time').first();
			await expect(t).toHaveText('Ended', { timeout: 15_000 });
			await page.waitForTimeout(2500);
			expect(await t.innerText()).toBe('Ended');
			expect(await page.locator('.auction-info .facts').innerText()).not.toMatch(/-\d/);
			await expect(page.locator('.auction-info .facts').getByText('Active'), 'BUG candidate: status still says Active after countdown hit zero').toHaveCount(0);
		} finally {
			await redis.del(key);
			await redis.hset(key, orig);
		}
	});
});

test.describe('phone width 390px', () => {
	test.use({ viewport: { width: 390, height: 844 } });

	test('grid has 2 columns, filter panel toggles, no horizontal scroll', async ({ page }) => {
		await page.goto('/auctions');
		await expect(cards(page).first()).toBeVisible();
		const cols = await page.locator('.auction-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
		expect(cols).toBe(2);
		const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
		expect(await noScroll()).toBe(true);
		const toggle = page.getByRole('button', { name: 'Filters' });
		await expect(page.locator('#auction-filters')).toBeHidden();
		await toggle.click();
		await expect(page.locator('#auction-filters')).toBeVisible();
		expect(await noScroll()).toBe(true);
		await toggle.click();
		await expect(page.locator('#auction-filters')).toBeHidden();
	});

	test('detail page readable without horizontal scroll (long title, active and ended)', async ({ page }) => {
		const [a] = await sql("SELECT id, title FROM auctions WHERE status='active' ORDER BY id LIMIT 1");
		await sql('UPDATE auctions SET title=$2 WHERE id=$1', [a.id, 'W'.repeat(100)]);
		try {
			await page.goto(`/auctions/${a.id}`);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'long unbroken title overflows').toBe(true);
			const [e] = await sql("SELECT id FROM auctions WHERE status='ended' ORDER BY id LIMIT 1");
			await page.goto(`/auctions/${e.id}`);
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
		} finally {
			await sql('UPDATE auctions SET title=$2 WHERE id=$1', [a.id, a.title]);
		}
	});
});
