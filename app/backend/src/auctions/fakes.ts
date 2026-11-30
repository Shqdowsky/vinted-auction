// In-memory test doubles for the auction repo and the Redis live store.
import type { AuctionRepo, BidRow, DetailRow, ListFilters, LiveAuction, LiveStore, SummaryRow } from './types';

export const seller = { id: 7, name: 'Sella', avatar: null };

export function summaryRow(over: Partial<SummaryRow> = {}): SummaryRow {
	return {
		id: 1,
		title: 'Red jacket',
		category: 'women',
		status: 'active',
		image: '/uploads/a.png',
		startPrice: 500,
		currentPrice: 500,
		bidCount: 0,
		endsAt: new Date('2026-12-01T10:00:00.000Z'),
		seller,
		...over,
	};
}

export function detailRow(over: Partial<DetailRow> = {}): DetailRow {
	return {
		id: 1,
		title: 'Red jacket',
		description: 'Nice',
		category: 'women',
		status: 'active',
		startPrice: 500,
		minIncrement: 50,
		currentPrice: 500,
		bidCount: 0,
		endsAt: new Date('2026-12-01T10:00:00.000Z'),
		createdAt: new Date('2026-11-20T10:00:00.000Z'),
		finalPrice: null,
		winnerId: null,
		lastBidderId: null,
		winner: null,
		seller: { ...seller, createdAt: new Date('2026-01-01T00:00:00.000Z'), auctionsSold: 3 },
		images: [
			{ url: '/uploads/a.png', position: 0 },
			{ url: '/uploads/b.png', position: 1 },
		],
		...over,
	};
}

export class FakeAuctionRepo implements AuctionRepo {
	listCalls: ListFilters[] = [];
	listResult: { rows: SummaryRow[]; total: number } = { rows: [], total: 0 };
	details = new Map<number, DetailRow>();
	bids = new Map<number, BidRow[]>();

	async list(filters: ListFilters) {
		this.listCalls.push(filters);
		return this.listResult;
	}

	async findDetail(id: number) {
		return this.details.get(id) ?? null;
	}

	async listBids(auctionId: number, page: number) {
		const all = this.bids.get(auctionId);
		if (!all) return null;
		return { rows: all.slice((page - 1) * 20, page * 20), total: all.length };
	}
}

export class FakeLiveStore implements LiveStore {
	live = new Map<number, LiveAuction>();
	calls: number[][] = [];

	async getMany(ids: number[]) {
		this.calls.push(ids);
		const out = new Map<number, LiveAuction>();
		for (const id of ids) {
			const v = this.live.get(id);
			if (v) out.set(id, v);
		}
		return out;
	}
}
