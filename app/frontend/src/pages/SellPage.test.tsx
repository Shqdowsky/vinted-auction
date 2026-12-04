import { MAX_AUCTION_DURATION_DAYS, MAX_DESCRIPTION_LENGTH, MAX_IMAGES, MAX_IMAGE_BYTES, MIN_INCREMENT, MIN_START_PRICE } from '@auction/shared';
import { File as NodeFile } from 'node:buffer';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../app/routes';
import { auctionsApi } from '../features/auctions/auctionsApi';
import { toLocalInputValue } from '../features/auctions/createAuctionValidation';
import { formatMoney } from '../lib/format';
import { API_URL } from '../lib/config';
import { noNotifications } from '../test/handlers';
import { renderRoutes } from '../test/utils';

const server = setupServer(noNotifications);
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const DAY = 24 * 60 * 60 * 1000;
let created = 0;
const createObjectURL = vi.fn(() => `blob:preview-${++created}`);
const revokeObjectURL = vi.fn();

beforeEach(() => {
	created = 0;
	createObjectURL.mockClear();
	revokeObjectURL.mockClear();
	URL.createObjectURL = createObjectURL;
	URL.revokeObjectURL = revokeObjectURL;
});

function png(name: string, size = 10): File {
	const f = new NodeFile(['x'], name, { type: 'image/png' }) as unknown as File;
	Object.defineProperty(f, 'size', { value: size });
	return f;
}

const endsLocal = () => toLocalInputValue(new Date(Date.now() + 2 * DAY));

function openSell() {
	return renderRoutes(routes, '/sell', { loggedIn: true });
}

async function fillValid(files: File[] = [png('a.png'), png('b.png')]) {
	await userEvent.type(screen.getByLabelText(/^title/i), 'Vintage jacket');
	await userEvent.type(screen.getByLabelText(/^description/i), 'Barely worn');
	await userEvent.selectOptions(screen.getByLabelText(/^category/i), 'women');
	await userEvent.type(screen.getByLabelText(/^start price/i), '12.50');
	await userEvent.type(screen.getByLabelText(/^minimum increment/i), '1');
	fireEvent.change(screen.getByLabelText(/^ends at/i), { target: { value: endsLocal() } });
	if (files.length > 0) await userEvent.upload(screen.getByLabelText(/^images/i), files);
}

const previewList = () => screen.getByRole('list', { name: 'Selected images' });
const previewImages = () => within(previewList()).getAllByRole('img');

const submit = () => userEvent.click(screen.getByRole('button', { name: /^(publish|create|list)/i }));

const detail404 = http.get(`${API_URL}/auctions/55`, () => HttpResponse.json({ error: 'not_found' }, { status: 404 }));

describe('SellPage', () => {
	it('redirects a logged-out visitor to /login', () => {
		const { router } = renderRoutes(routes, '/sell');
		expect(router.state.location.pathname).toBe('/login');
	});

	it('shows the shared minimums and the date range as help text', () => {
		openSell();
		expect(screen.getByText(new RegExp(`at least ${formatMoney(MIN_START_PRICE).replace('.', '\\.')}`, 'i'))).toBeInTheDocument();
		expect(screen.getByText(new RegExp(`at least ${formatMoney(MIN_INCREMENT).replace('.', '\\.')}`, 'i'))).toBeInTheDocument();
		expect(screen.getByText(new RegExp(`${MAX_AUCTION_DURATION_DAYS} days`))).toBeInTheDocument();
		const ends = screen.getByLabelText(/^ends at/i);
		expect(ends).toHaveAttribute('type', 'datetime-local');
		expect(ends).toHaveAttribute('min');
		expect(ends).toHaveAttribute('max');
	});

	it.each([
		['designer', 'Designer'],
		['books_media', 'Books & media'],
	])('offers the category %s', async (value, label) => {
		openSell();
		const select = screen.getByLabelText(/^category/i);
		expect(within(select).getByRole('option', { name: label })).toHaveValue(value);
		await userEvent.selectOptions(select, value);
		expect(select).toHaveValue(value);
	});

	it('counts description characters', async () => {
		openSell();
		await userEvent.type(screen.getByLabelText(/^description/i), 'abc');
		expect(screen.getByText(`3 / ${MAX_DESCRIPTION_LENGTH}`)).toBeInTheDocument();
	});

	it('sends the right multipart fields (cents, ISO UTC, files in order) and redirects to the new auction', async () => {
		// Node Files stand in for browser Files (jsdom Files stall the request in this environment), so the handler checks the header and the test records what the app appends.
		const appended: [string, FormDataEntryValue][] = [];
		const realAppend = FormData.prototype.append;
		const spy = vi.spyOn(FormData.prototype, 'append').mockImplementation(function (this: FormData, ...args: unknown[]) {
			appended.push([args[0] as string, args[1] as FormDataEntryValue]);
			return (realAppend as (...a: unknown[]) => void).apply(this, args);
		});
		let contentType = '';
		server.use(
			http.post(`${API_URL}/auctions`, ({ request }) => {
				contentType = request.headers.get('content-type') ?? '';
				return HttpResponse.json({ auction: { id: 55 } }, { status: 201 });
			}),
			detail404,
		);
		const { router } = openSell();
		const local = endsLocal();
		await fillValid();
		fireEvent.change(screen.getByLabelText(/^ends at/i), { target: { value: local } });
		await submit();
		await waitFor(() => expect(router.state.location.pathname).toBe('/auctions/55'));
		spy.mockRestore();
		expect(contentType).toMatch(/^multipart\/form-data; boundary=/);
		const texts = appended.filter(([, v]) => typeof v === 'string');
		expect(texts).toEqual([
			['title', 'Vintage jacket'],
			['description', 'Barely worn'],
			['category', 'women'],
			['startPrice', '1250'],
			['minIncrement', '100'],
			['endsAt', new Date(local).toISOString()],
		]);
		expect(appended.filter(([n]) => n === 'images').map(([, f]) => (f as File).name)).toEqual(['a.png', 'b.png']);
	});

	it('invalidates the auction list so /auctions shows the new item', async () => {
		let listCalls = 0;
		server.use(
			http.get(`${API_URL}/auctions`, () => {
				listCalls++;
				return HttpResponse.json({ items: [], page: 1, pageSize: 20, total: 0 });
			}),
			http.post(`${API_URL}/auctions`, () => HttpResponse.json({ auction: { id: 55 } }, { status: 201 })),
			detail404,
		);
		const { store, router } = openSell();
		store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		await waitFor(() => expect(listCalls).toBe(1));
		await fillValid();
		await submit();
		await waitFor(() => expect(router.state.location.pathname).toBe('/auctions/55'));
		await waitFor(() => expect(listCalls).toBe(2));
	});

	it('blocks the request and marks each invalid field when the form is empty', async () => {
		let calls = 0;
		server.use(http.post(`${API_URL}/auctions`, () => (calls++, HttpResponse.json({}, { status: 201 }))));
		openSell();
		await submit();
		for (const label of [/^title/i, /^category/i, /^start price/i, /^minimum increment/i, /^ends at/i]) {
			const input = screen.getByLabelText(label);
			expect(input).toHaveAttribute('aria-invalid', 'true');
			const id = input.getAttribute('aria-describedby') ?? '';
			expect(id.split(' ').some((i) => document.getElementById(i)?.textContent)).toBe(true);
		}
		expect(screen.getByText('Add at least one image.')).toBeInTheDocument();
		expect(calls).toBe(0);
	});

	it.each([
		['start price below the minimum', /^start price/i, '0.99'],
		['increment below the minimum', /^minimum increment/i, '0.10'],
	])('blocks a %s', async (_name, label, value) => {
		let calls = 0;
		server.use(http.post(`${API_URL}/auctions`, () => (calls++, HttpResponse.json({}, { status: 201 }))));
		openSell();
		await fillValid();
		await userEvent.clear(screen.getByLabelText(label));
		await userEvent.type(screen.getByLabelText(label), value);
		await submit();
		expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true');
		expect(calls).toBe(0);
	});

	it('blocks an end date beyond the allowed range', async () => {
		let calls = 0;
		server.use(http.post(`${API_URL}/auctions`, () => (calls++, HttpResponse.json({}, { status: 201 }))));
		openSell();
		await fillValid();
		fireEvent.change(screen.getByLabelText(/^ends at/i), { target: { value: toLocalInputValue(new Date(Date.now() + (MAX_AUCTION_DURATION_DAYS + 2) * DAY)) } });
		await submit();
		expect(screen.getByLabelText(/^ends at/i)).toHaveAttribute('aria-invalid', 'true');
		expect(calls).toBe(0);
	});

	it('keeps the accepted images and names every rejected file', async () => {
		openSell();
		const user = userEvent.setup({ applyAccept: false });
		const gif = new File(['x'], 'clip.gif', { type: 'image/gif' });
		await user.upload(screen.getByLabelText(/^images/i), [png('ok.png'), gif, png('huge.png', MAX_IMAGE_BYTES + 1)]);
		const alert = screen.getByTestId('images-errors');
		expect(within(alert).getByText(/clip\.gif/)).toBeInTheDocument();
		expect(within(alert).getByText(/huge\.png/)).toBeInTheDocument();
		expect(previewImages()).toHaveLength(1);
		expect(screen.getByRole('button', { name: /remove ok\.png/i })).toBeInTheDocument();
	});

	it('limits the number of images', async () => {
		openSell();
		await userEvent.upload(
			screen.getByLabelText(/^images/i),
			Array.from({ length: MAX_IMAGES + 1 }, (_, i) => png(`p${i}.png`)),
		);
		expect(previewImages()).toHaveLength(MAX_IMAGES);
		expect(screen.getByTestId('images-errors')).toHaveTextContent(`p${MAX_IMAGES}.png`);
	});

	it('labels the first image Cover', async () => {
		openSell();
		await userEvent.upload(screen.getByLabelText(/^images/i), [png('a.png'), png('b.png')]);
		const items = within(previewList()).getAllByRole('listitem');
		expect(within(items[0]).getByText('Cover')).toBeInTheDocument();
		expect(within(items[1]).queryByText('Cover')).not.toBeInTheDocument();
	});

	it('creates previews, revokes one on remove and the rest on unmount', async () => {
		const { unmount } = openSell();
		await userEvent.upload(screen.getByLabelText(/^images/i), [png('a.png'), png('b.png')]);
		expect(createObjectURL).toHaveBeenCalledTimes(2);
		await userEvent.click(screen.getByRole('button', { name: /remove a\.png/i }));
		expect(revokeObjectURL).toHaveBeenCalledTimes(1);
		expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-1');
		unmount();
		cleanup();
		expect(revokeObjectURL).toHaveBeenCalledWith('blob:preview-2');
		expect(revokeObjectURL).toHaveBeenCalledTimes(2);
	});

	it('maps server validation details to the matching fields and keeps what was typed', async () => {
		server.use(
			http.post(`${API_URL}/auctions`, () =>
				HttpResponse.json(
					{ error: 'validation_error', details: { title: 'Title taken', endsAt: 'Too soon', images: 'Bad file type' } },
					{ status: 400 },
				),
			),
		);
		openSell();
		await fillValid();
		await submit();
		const title = screen.getByLabelText(/^title/i);
		expect(title).toHaveAttribute('aria-invalid', 'true');
		expect(screen.getByText('Title taken')).toBeInTheDocument();
		expect(screen.getByText('Too soon')).toBeInTheDocument();
		expect(within(screen.getByTestId('images-errors')).getByText('Bad file type')).toBeInTheDocument();
		expect(title).toHaveValue('Vintage jacket');
		expect(screen.getByLabelText(/^start price/i)).toHaveValue('12.50');
		expect(previewImages()).toHaveLength(2);
	});

	it('shows a general message for other errors', async () => {
		server.use(http.post(`${API_URL}/auctions`, () => HttpResponse.json({ error: 'internal_error' }, { status: 500 })));
		openSell();
		await fillValid();
		await submit();
		expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong. Please try again.');
		expect(screen.getByLabelText(/^title/i)).toHaveValue('Vintage jacket');
	});

	it('clears the session on 401 and sends the user to /login', async () => {
		server.use(http.post(`${API_URL}/auctions`, () => HttpResponse.json({ error: 'unauthorized' }, { status: 401 })));
		const { store, router } = openSell();
		await fillValid();
		await submit();
		await waitFor(() => expect(store.getState().auth.token).toBeNull());
		await waitFor(() => expect(router.state.location.pathname).toBe('/login'));
	});

	it('sends one request on a double submit and disables the button while busy', async () => {
		let calls = 0;
		let release: () => void = () => undefined;
		const gate = new Promise<void>((r) => (release = r));
		server.use(
			http.post(`${API_URL}/auctions`, async () => {
				calls++;
				await gate;
				return HttpResponse.json({ auction: { id: 55 } }, { status: 201 });
			}),
			detail404,
		);
		openSell();
		await fillValid();
		const button = screen.getByRole('button', { name: /^(publish|create|list)/i });
		fireEvent.click(button);
		fireEvent.click(button);
		await waitFor(() => expect(button).toBeDisabled());
		expect(button).toHaveAttribute('aria-busy', 'true');
		release();
		await waitFor(() => expect(calls).toBe(1));
	});
});
