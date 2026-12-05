import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuctionDetail, AuctionSummary, Bid, Paged } from '@auction/shared';
import { makeStore } from '../../app/store';
import { API_URL } from '../../lib/config';
import { parseApiError } from '../../lib/apiError';
import { auctionsApi } from './auctionsApi';

const seller = { id: 2, name: 'Bob', avatar: null };
const summary: AuctionSummary = {
	id: 7,
	title: 'Denim jacket',
	category: 'women',
	status: 'active',
	image: '/uploads/a.png',
	startPrice: 1000,
	currentPrice: 1500,
	bidCount: 2,
	endsAt: '2026-12-01T10:00:00.000Z',
	seller,
};
const detail: AuctionDetail = {
	id: 7,
	title: 'Denim jacket',
	description: 'Nice',
	category: 'women',
	status: 'active',
	images: [{ url: '/uploads/a.png', position: 0 }],
	startPrice: 1000,
	minIncrement: 50,
	currentPrice: 1500,
	bidCount: 2,
	endsAt: '2026-12-01T10:00:00.000Z',
	createdAt: '2026-11-27T10:00:00.000Z',
	leaderId: 5,
	winner: null,
	finalPrice: null,
	seller: { ...seller, memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 3 },
	serverTime: '2026-11-30T12:00:00.000Z',
};
const bid: Bid = { id: 1, auctionId: 7, amount: 1500, createdAt: '2026-11-30T11:00:00.000Z', user: { id: 5, name: 'Cleo', avatar: null } };

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => localStorage.clear());

describe('getAuctions', () => {
	it('returns the paged list', async () => {
		const body: Paged<AuctionSummary> = { items: [summary], page: 1, pageSize: 20, total: 1 };
		server.use(http.get(`${API_URL}/auctions`, () => HttpResponse.json(body)));
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		expect(res.data).toEqual(body);
	});

	it('sends only the defined query params', async () => {
		let search = '';
		server.use(
			http.get(`${API_URL}/auctions`, ({ request }) => {
				search = new URL(request.url).search;
				return HttpResponse.json({ items: [], page: 2, pageSize: 20, total: 0 });
			}),
		);
		const store = makeStore();
		await store.dispatch(
			auctionsApi.endpoints.getAuctions.initiate({ category: 'men', status: 'ended', q: 'coat', minPrice: 500, maxPrice: 9000, sort: 'price_asc', page: 2 }),
		);
		const params = new URLSearchParams(search);
		expect(Object.fromEntries(params)).toEqual({ category: 'men', status: 'ended', q: 'coat', minPrice: '500', maxPrice: '9000', sort: 'price_asc', page: '2' });
		await store.dispatch(auctionsApi.endpoints.getAuctions.initiate({ sort: 'newest' }));
		expect(search).toBe('?sort=newest');
	});

	it('exposes a parseable 400 validation_error', async () => {
		server.use(http.get(`${API_URL}/auctions`, () => HttpResponse.json({ error: 'validation_error', details: { sort: 'invalid' } }, { status: 400 })));
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		expect(res.error).toBeDefined();
		expect(parseApiError(res.error)).toEqual({ code: 'validation_error', details: { sort: 'invalid' } });
	});
});

describe('getAuction', () => {
	it('unwraps the auction from the response', async () => {
		server.use(http.get(`${API_URL}/auctions/7`, () => HttpResponse.json({ auction: detail })));
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuction.initiate(7));
		expect(res.data).toEqual(detail);
	});

	it('stores the clock offset from serverTime when the response arrives', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2026-11-30T12:05:00.000Z')); // browser 5 min ahead of detail.serverTime
		try {
			server.use(http.get(`${API_URL}/auctions/7`, () => HttpResponse.json({ auction: detail })));
			const store = makeStore();
			await store.dispatch(auctionsApi.endpoints.getAuction.initiate(7));
			expect(store.getState().clock.offset).toBe(-5 * 60_000);
		} finally {
			vi.useRealTimers();
		}
	});

	it('exposes a parseable 404 not_found', async () => {
		server.use(http.get(`${API_URL}/auctions/999`, () => HttpResponse.json({ error: 'not_found' }, { status: 404 })));
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuction.initiate(999));
		expect(res.error).toMatchObject({ status: 404 });
		expect(parseApiError(res.error).code).toBe('not_found');
	});

	it('refetching one auction does not refetch the list', async () => {
		let listCalls = 0;
		let detailCalls = 0;
		server.use(
			http.get(`${API_URL}/auctions`, () => {
				listCalls++;
				return HttpResponse.json({ items: [summary], page: 1, pageSize: 20, total: 1 });
			}),
			http.get(`${API_URL}/auctions/7`, () => {
				detailCalls++;
				return HttpResponse.json({ auction: detail });
			}),
		);
		const store = makeStore();
		const list = store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		const one = store.dispatch(auctionsApi.endpoints.getAuction.initiate(7));
		await Promise.all([list, one]);
		await store.dispatch(auctionsApi.endpoints.getAuction.initiate(7, { forceRefetch: true }));
		expect(detailCalls).toBe(2);
		expect(listCalls).toBe(1);
	});
});

describe('getAuctionBids', () => {
	it('requests the page and returns the paged bids', async () => {
		let page: string | null = null;
		const body: Paged<Bid> = { items: [bid], page: 2, pageSize: 20, total: 21 };
		server.use(
			http.get(`${API_URL}/auctions/7/bids`, ({ request }) => {
				page = new URL(request.url).searchParams.get('page');
				return HttpResponse.json(body);
			}),
		);
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuctionBids.initiate({ id: 7, page: 2 }));
		expect(page).toBe('2');
		expect(res.data).toEqual(body);
	});

	it('exposes a parseable 404 for an unknown auction', async () => {
		server.use(http.get(`${API_URL}/auctions/999/bids`, () => HttpResponse.json({ error: 'not_found' }, { status: 404 })));
		const store = makeStore();
		const res = await store.dispatch(auctionsApi.endpoints.getAuctionBids.initiate({ id: 999, page: 1 }));
		expect(parseApiError(res.error).code).toBe('not_found');
	});
});
