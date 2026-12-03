import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { createAuctionsRouter } from '../routes/auctions.routes';
import { FakeAuctionRepo, FakeLiveStore, detailRow, seller, summaryRow } from './fakes';
import type { BidRow } from '../types';

const NOW = new Date('2026-11-30T12:00:00.000Z');

function setup() {
	const repo = new FakeAuctionRepo();
	const live = new FakeLiveStore();
	const app = createApp({
		corsOrigin: 'http://localhost:5173',
		uploadsDir: '.',
		health: async () => ({ postgres: true, redis: true }),
		routes: [['/auctions', createAuctionsRouter({ repo, live, now: () => NOW })]],
	});
	return { repo, live, app };
}

describe('GET /auctions validation', () => {
	it.each([
		['category=shoes', 'category'],
		['status=sold', 'status'],
		['sort=cheapest', 'sort'],
		['minPrice=abc', 'minPrice'],
		['maxPrice=1.5', 'maxPrice'],
		['minPrice=-1', 'minPrice'],
		['minPrice=99999999999', 'minPrice'],
		['page=0', 'page'],
		['page=abc', 'page'],
		['page=1&page=2', 'page'],
		['minPrice=500&maxPrice=100', 'minPrice'],
		['q=%00', 'q'],
		['q=a%00b', 'q'],
		['category=%00', 'category'],
		['status=%00', 'status'],
		['sort=%00', 'sort'],
		['page=%00', 'page'],
	])('rejects ?%s with 400 validation_error naming %s', async (qs, field) => {
		const { app, repo } = setup();
		const res = await request(app).get(`/auctions?${qs}`);
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
		expect(res.body.details).toHaveProperty(field);
		expect(repo.listCalls).toHaveLength(0);
	});

	it('applies defaults: status active, sort newest, page 1', async () => {
		const { app, repo } = setup();
		const res = await request(app).get('/auctions');
		expect(res.status).toBe(200);
		expect(repo.listCalls[0]).toEqual({ status: 'active', sort: 'newest', page: 1 });
		expect(res.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
	});

	it('passes every filter through as typed values and ignores a blank q', async () => {
		const { app, repo } = setup();
		await request(app).get(
			'/auctions?category=men&status=ended&q=%20coat%20&minPrice=100&maxPrice=900&sort=price_desc&page=3',
		);
		expect(repo.listCalls[0]).toEqual({
			category: 'men',
			status: 'ended',
			q: 'coat',
			minPrice: 100,
			maxPrice: 900,
			sort: 'price_desc',
			page: 3,
		});
		await request(app).get('/auctions?q=%20%20');
		expect(repo.listCalls[1]!.q).toBeUndefined();
	});

	it('accepts minPrice equal to maxPrice', async () => {
		const { app } = setup();
		expect((await request(app).get('/auctions?minPrice=500&maxPrice=500')).status).toBe(200);
	});
});

describe('GET /auctions response', () => {
	it('maps rows to AuctionSummary (ISO dates, public seller only)', async () => {
		const { app, repo } = setup();
		repo.listResult = { rows: [summaryRow({ image: null })], total: 41 };
		const res = await request(app).get('/auctions?page=3');
		expect(res.body.total).toBe(41);
		expect(res.body.page).toBe(3);
		expect(res.body.items[0]).toEqual({
			id: 1,
			title: 'Red jacket',
			category: 'women',
			status: 'active',
			image: null,
			startPrice: 500,
			currentPrice: 500,
			bidCount: 0,
			endsAt: '2026-12-01T10:00:00.000Z',
			seller,
		});
	});

	it('overlays Redis values on active rows with one batched call and leaves finished rows alone', async () => {
		const { app, repo, live } = setup();
		repo.listResult = {
			rows: [
				summaryRow({ id: 1 }),
				summaryRow({ id: 2 }),
				summaryRow({ id: 3, status: 'ended', currentPrice: 900, bidCount: 4 }),
			],
			total: 3,
		};
		live.live.set(1, {
			currentPrice: 800,
			bidCount: 6,
			endsAt: new Date('2026-12-01T10:02:00.000Z'),
			status: 'active',
			leaderId: 4,
		});
		live.live.set(3, { currentPrice: 1, bidCount: 1, endsAt: NOW, status: 'active', leaderId: null });
		const res = await request(app).get('/auctions?status=active');
		expect(live.calls).toEqual([[1, 2]]);
		const [a, b, c] = res.body.items;
		expect(a).toMatchObject({ currentPrice: 800, bidCount: 6, endsAt: '2026-12-01T10:02:00.000Z' });
		// Missing hash: Postgres values, no failure.
		expect(b).toMatchObject({ currentPrice: 500, bidCount: 0, endsAt: '2026-12-01T10:00:00.000Z' });
		expect(c).toMatchObject({ currentPrice: 900, bidCount: 4 });
	});

	it('does not call Redis when no row is active', async () => {
		const { app, repo, live } = setup();
		repo.listResult = { rows: [summaryRow({ status: 'unsold' })], total: 1 };
		await request(app).get('/auctions?status=unsold');
		expect(live.calls).toHaveLength(0);
	});

	it('returns empty items with the real total for a page past the end', async () => {
		const { app, repo } = setup();
		repo.listResult = { rows: [], total: 25 };
		const res = await request(app).get('/auctions?page=9');
		expect(res.body).toEqual({ items: [], page: 9, pageSize: 20, total: 25 });
	});
});

describe('GET /auctions/:id', () => {
	it.each(['abc', '0', '-1', '1.5', '99999999999'])('returns 404 not_found for id %s', async (id) => {
		const { app } = setup();
		const res = await request(app).get(`/auctions/${id}`);
		expect(res.status).toBe(404);
		expect(res.body.error).toBe('not_found');
	});

	it('returns 404 for an unknown auction', async () => {
		const { app } = setup();
		expect((await request(app).get('/auctions/5')).status).toBe(404);
	});

	it('uses Redis for live fields while active and turns an empty leader into null', async () => {
		const { app, repo, live } = setup();
		repo.details.set(1, detailRow());
		live.live.set(1, {
			currentPrice: 650,
			bidCount: 3,
			endsAt: new Date('2026-12-01T10:02:00.000Z'),
			status: 'active',
			leaderId: null,
		});
		const res = await request(app).get('/auctions/1');
		expect(res.status).toBe(200);
		expect(res.body.auction).toEqual({
			id: 1,
			title: 'Red jacket',
			description: 'Nice',
			category: 'women',
			status: 'active',
			images: [
				{ url: '/uploads/a.png', position: 0 },
				{ url: '/uploads/b.png', position: 1 },
			],
			startPrice: 500,
			minIncrement: 50,
			currentPrice: 650,
			bidCount: 3,
			endsAt: '2026-12-01T10:02:00.000Z',
			createdAt: '2026-11-20T10:00:00.000Z',
			leaderId: null,
			winner: null,
			finalPrice: null,
			seller: { ...seller, memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 3 },
			serverTime: NOW.toISOString(),
		});
	});

	it('uses the Redis leader id when present', async () => {
		const { app, repo, live } = setup();
		repo.details.set(1, detailRow());
		live.live.set(1, { currentPrice: 650, bidCount: 3, endsAt: NOW, status: 'active', leaderId: 12 });
		expect((await request(app).get('/auctions/1')).body.auction.leaderId).toBe(12);
	});

	it('falls back to Postgres and warns when the hash is missing for an active auction', async () => {
		const { app, repo } = setup();
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
		repo.details.set(1, detailRow({ currentPrice: 700, bidCount: 2, lastBidderId: 9 }));
		const res = await request(app).get('/auctions/1');
		expect(res.status).toBe(200);
		expect(res.body.auction).toMatchObject({ currentPrice: 700, bidCount: 2, leaderId: 9, status: 'active' });
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});

	it('ignores Redis for an ended auction and exposes winner and finalPrice', async () => {
		const { app, repo, live } = setup();
		const winner = { id: 4, name: 'Winn', avatar: '/uploads/w.png' };
		repo.details.set(
			2,
			detailRow({ id: 2, status: 'ended', currentPrice: 900, finalPrice: 900, bidCount: 5, winnerId: 4, winner }),
		);
		live.live.set(2, { currentPrice: 1, bidCount: 1, endsAt: NOW, status: 'active', leaderId: 99 });
		const res = await request(app).get('/auctions/2');
		expect(live.calls).toHaveLength(0);
		expect(res.body.auction).toMatchObject({
			status: 'ended',
			currentPrice: 900,
			finalPrice: 900,
			bidCount: 5,
			leaderId: 4,
			winner,
		});
	});

	it('gives an unsold auction no winner, no finalPrice and no leader', async () => {
		const { app, repo } = setup();
		repo.details.set(3, detailRow({ id: 3, status: 'unsold' }));
		const res = await request(app).get('/auctions/3');
		expect(res.body.auction).toMatchObject({
			status: 'unsold',
			winner: null,
			finalPrice: null,
			leaderId: null,
			bidCount: 0,
		});
	});
});

describe('GET /auctions/:id/bids', () => {
	const bid = (id: number): BidRow => ({
		id,
		auctionId: 1,
		amount: 500 + id * 50,
		createdAt: new Date(NOW.getTime() - (100 - id) * 1000),
		user: { id: 3, name: 'Bidder', avatar: null },
	});

	it.each(['abc', '0', '99999999999'])('returns 404 for id %s', async (id) => {
		const { app } = setup();
		expect((await request(app).get(`/auctions/${id}/bids`)).status).toBe(404);
	});

	it('returns 404 for an unknown auction', async () => {
		const { app } = setup();
		expect((await request(app).get('/auctions/5/bids')).body.error).toBe('not_found');
	});

	it('returns total 0 and empty items for an auction without bids', async () => {
		const { app, repo } = setup();
		repo.bids.set(1, []);
		const res = await request(app).get('/auctions/1/bids');
		expect(res.status).toBe(200);
		expect(res.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
	});

	it('maps rows to Bid with the public user only', async () => {
		const { app, repo } = setup();
		repo.bids.set(1, [bid(2)]);
		const res = await request(app).get('/auctions/1/bids');
		expect(res.body.items[0]).toEqual({
			id: 2,
			auctionId: 1,
			amount: 600,
			createdAt: bid(2).createdAt.toISOString(),
			user: { id: 3, name: 'Bidder', avatar: null },
		});
	});

	it('validates page and paginates', async () => {
		const { app, repo } = setup();
		repo.bids.set(
			1,
			Array.from({ length: 25 }, (_, i) => bid(25 - i)),
		);
		expect((await request(app).get('/auctions/1/bids?page=0')).status).toBe(400);
		const p2 = await request(app).get('/auctions/1/bids?page=2');
		expect(p2.body.items).toHaveLength(5);
		expect(p2.body.total).toBe(25);
		expect(p2.body.page).toBe(2);
	});
});
