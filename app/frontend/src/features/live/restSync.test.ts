import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeStore } from '../../app/store';
import { API_URL } from '../../lib/config';
import { testUser } from '../../test/utils';
import { auctionsApi } from '../auctions/auctionsApi';
import { setCredentials } from '../auth/authSlice';

const endsAt = '2026-12-10T10:00:00.000Z';
const base = { id: 7, currentPrice: 1500, bidCount: 2, endsAt };
const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => localStorage.clear());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('REST answers reach the live slice', () => {
	it('auction detail, with its leader', async () => {
		server.use(http.get(`${API_URL}/auctions/7`, () => HttpResponse.json({ auction: { ...base, leaderId: 5, serverTime: new Date().toISOString() } })));
		const store = makeStore();
		await store.dispatch(auctionsApi.endpoints.getAuction.initiate(7));
		await vi.waitFor(() => expect(store.getState().live.auctions[7]?.values).toEqual({ currentPrice: 1500, bidCount: 2, endsAt, leaderId: 5 }));
	});

	it('every list row, and a refetch with fresher data notices that I lost the lead', async () => {
		let leaderId = testUser.id;
		let bidCount = 2;
		server.use(
			http.get(`${API_URL}/auctions/7`, () => HttpResponse.json({ auction: { ...base, bidCount, leaderId, serverTime: new Date().toISOString() } })),
			http.get(`${API_URL}/auctions`, () => HttpResponse.json({ items: [base, { ...base, id: 8, bidCount: 4 }], page: 1, pageSize: 20, total: 2 })),
		);
		const store = makeStore();
		store.dispatch(setCredentials({ user: testUser, token: 'tok' }));
		await store.dispatch(auctionsApi.endpoints.getAuctions.initiate({}));
		await vi.waitFor(() => expect(store.getState().live.auctions[8]?.values?.bidCount).toBe(4));
		expect(store.getState().live.auctions[7]?.values?.bidCount).toBe(2);

		const query = store.dispatch(auctionsApi.endpoints.getAuction.initiate(7));
		await query;
		await vi.waitFor(() => expect(store.getState().live.auctions[7]?.values?.leaderId).toBe(testUser.id));
		leaderId = 99;
		bidCount = 3;
		await query.refetch();
		await vi.waitFor(() => expect(store.getState().live.auctions[7]?.outbid).toBe(true));
	});
});
