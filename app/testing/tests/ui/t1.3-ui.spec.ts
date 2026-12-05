import { expect, test, type Page } from '@playwright/test';
import { CATEGORIES } from '@auction/shared';

// T1.3 UI: register, login, logout, refresh keeps session, protected route redirect, header state, category links.

const run = Date.now().toString(36);
let n = 0;
const email = () => `t13-${run}-${++n}@example.com`;
const PASSWORD = 'password123';
const LABELS: Record<(typeof CATEGORIES)[number], string> = {
	women: 'Women',
	men: 'Men',
	kids: 'Kids',
	home: 'Home',
	electronics: 'Electronics',
	hobbies: 'Hobbies & collectables',
	sports: 'Sports',
};

async function signUp(page: Page, name: string, mail: string) {
	await page.goto('/register');
	await page.getByLabel('Name').fill(name);
	await page.getByLabel('Email').fill(mail);
	await page.getByLabel('Password').fill(PASSWORD);
	await page.getByRole('button', { name: 'Sign up' }).click();
}
const accountButton = (page: Page) => page.getByRole('button', { name: 'Account menu' });

test.describe('header when logged out', () => {
	test('shows Sign up | Log in and no account menu', async ({ page }) => {
		await page.goto('/');
		const header = page.locator('header');
		await expect(header.getByRole('link', { name: 'Sign up' })).toBeVisible();
		await expect(header.getByRole('link', { name: 'Log in' })).toBeVisible();
		await expect(accountButton(page)).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Notifications' })).toHaveCount(0);
	});

	test('category links navigate to /auctions?category=<enum value>', async ({ page }) => {
		await page.goto('/');
		const nav = page.getByRole('navigation', { name: 'Categories' });
		await expect(nav.getByRole('link')).toHaveCount(CATEGORIES.length);
		for (const c of CATEGORIES) {
			await nav.getByRole('link', { name: LABELS[c], exact: true }).click();
			await expect(page).toHaveURL(new RegExp(`/auctions\\?category=${c}$`));
		}
	});
});

test.describe('register', () => {
	test('happy path logs the user in and updates the header', async ({ page }) => {
		await signUp(page, 'Ann Tester', email());
		await expect(page).toHaveURL('/');
		await expect(accountButton(page)).toBeVisible();
		await expect(page.locator('header').getByRole('link', { name: 'Sign up' })).toHaveCount(0);
		await expect(page.getByRole('button', { name: 'Notifications' })).toBeVisible();
		await expect(accountButton(page)).toContainText('A');
	});

	test('client-side validation blocks empty and short input', async ({ page }) => {
		await page.goto('/register');
		await page.getByRole('button', { name: 'Sign up' }).click();
		await expect(page).toHaveURL(/\/register$/);
		await page.getByLabel('Name').fill('Ann');
		await page.getByLabel('Email').fill('not-an-email');
		await page.getByLabel('Password').fill('short');
		await page.getByRole('button', { name: 'Sign up' }).click();
		await expect(page).toHaveURL(/\/register$/);
		await expect(accountButton(page)).toHaveCount(0);
	});

	test('duplicate email shows an error and stays logged out', async ({ page }) => {
		const mail = email();
		await signUp(page, 'First User', mail);
		await expect(accountButton(page)).toBeVisible();
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'Log out' }).click();
		await signUp(page, 'Second User', mail);
		await expect(page.getByRole('alert')).toBeVisible();
		await expect(page).toHaveURL(/\/register$/);
		await expect(accountButton(page)).toHaveCount(0);
	});
});

test.describe('login, session and logout', () => {
	test('login works, wrong password shows an error', async ({ page }) => {
		const mail = email();
		await signUp(page, 'Login User', mail);
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'Log out' }).click();

		await page.goto('/login');
		await page.getByLabel('Email').fill(mail);
		await page.getByLabel('Password').fill('wrong-password');
		await page.getByRole('button', { name: 'Log in' }).click();
		await expect(page.getByRole('alert')).toBeVisible();
		await expect(accountButton(page)).toHaveCount(0);

		await page.getByLabel('Password').fill(PASSWORD);
		await page.getByRole('button', { name: 'Log in' }).click();
		await expect(page).toHaveURL('/');
		await expect(accountButton(page)).toBeVisible();
	});

	test('refresh keeps the session', async ({ page }) => {
		await signUp(page, 'Refresh User', email());
		await expect(accountButton(page)).toBeVisible();
		await page.reload();
		await expect(accountButton(page)).toBeVisible();
		await page.goto('/me/bids');
		await expect(page).toHaveURL(/\/me\/bids$/);
	});

	test('logout clears the session, also after a refresh', async ({ page }) => {
		await signUp(page, 'Logout User', email());
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'Log out' }).click();
		await expect(page.locator('header').getByRole('link', { name: 'Log in' })).toBeVisible();
		await expect(accountButton(page)).toHaveCount(0);
		await page.reload();
		await expect(page.locator('header').getByRole('link', { name: 'Log in' })).toBeVisible();
		expect(await page.evaluate(() => localStorage.getItem('auction.auth'))).toBeNull();
	});

	test('login and register pages redirect away when already logged in', async ({ page }) => {
		await signUp(page, 'Already In', email());
		await expect(accountButton(page)).toBeVisible();
		await page.goto('/login');
		await expect(page).toHaveURL('/');
		await page.goto('/register');
		await expect(page).toHaveURL('/');
	});
});

test.describe('protected routes', () => {
	for (const route of ['/me/bids', '/me/auctions', '/sell']) {
		test(`${route} redirects to /login when logged out`, async ({ page }) => {
			await page.goto(route);
			await expect(page).toHaveURL(/\/login$/);
		});
	}

	test('protected routes open when logged in', async ({ page }) => {
		await signUp(page, 'Route User', email());
		await expect(accountButton(page)).toBeVisible();
		for (const route of ['/me/bids', '/me/auctions', '/sell']) {
			await page.goto(route);
			await expect(page).toHaveURL(new RegExp(`${route}$`));
		}
	});

	test('account menu links go to profile, my bids and my auctions', async ({ page }) => {
		await signUp(page, 'Menu User', email());
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'My bids' }).click();
		await expect(page).toHaveURL(/\/me\/bids$/);
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'My auctions' }).click();
		await expect(page).toHaveURL(/\/me\/auctions$/);
		await accountButton(page).click();
		await page.getByRole('menuitem', { name: 'Profile' }).click();
		await expect(page).toHaveURL(/\/users\/\d+$/);
	});
});
