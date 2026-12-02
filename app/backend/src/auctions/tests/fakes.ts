// In-memory test doubles for the auction repo and the Redis live store.
import type {
	AuctionRepo,
	BidRow,
	CreateTx,
	DetailRow,
	ListFilters,
	LiveAuction,
	LiveStore,
	SummaryRow,
} from '../types';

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

type Step = 'begin' | 'insertAuction' | 'insertImages' | 'saveFile' | 'redis' | 'job' | 'readBack' | 'commit';
type CleanupStep = 'rollback' | 'removeHash' | 'removeJob' | 'removeFiles';

/**
 * One in-memory stand-in for the Postgres transaction + Redis hash + BullMQ job + upload folder.
 * Rows only become visible on commit and `rollback` discards them, like the real thing.
 * `failAt` throws at one forward step, `failCleanup` makes one cleanup step throw.
 */
export class FakeCreateStack {
	failAt: Step | undefined;
	failCleanup: CleanupStep | undefined;
	/** Thrown instead of the generic error at `failAt`. */
	failError: Error | undefined;
	calls: string[] = [];
	rows: DetailRow[] = [];
	images: Array<{ url: string; position: number }> = [];
	hashes = new Map<number, Record<string, string>>();
	jobs = new Map<number, number>();
	files = new Map<string, Buffer>();
	committed = false;
	private pendingRow: DetailRow | undefined;
	private pendingImages: Array<{ url: string; position: number }> = [];
	private nextId = 1;

	private step(name: Step): void {
		this.calls.push(name);
		if (this.failAt === name) throw this.failError ?? new Error(`forced failure at ${name}`);
	}

	private cleanup(name: CleanupStep): void {
		this.calls.push(name);
		if (this.failCleanup === name) throw new Error(`cleanup ${name} failed`);
	}

	// AuctionWriter
	async begin(): Promise<CreateTx> {
		this.step('begin');
		return {
			insertAuction: async (a) => {
				this.step('insertAuction');
				const id = this.nextId++;
				this.pendingRow = detailRow({
					id,
					title: a.title,
					description: a.description,
					category: a.category,
					startPrice: a.startPrice,
					minIncrement: a.minIncrement,
					currentPrice: a.startPrice,
					endsAt: a.endsAt,
					status: 'active',
					images: [],
				});
				return id;
			},
			insertImages: async (_id, imgs) => {
				this.step('insertImages');
				this.pendingImages = imgs;
			},
			findDetail: async () => {
				this.step('readBack');
				return this.pendingRow ? { ...this.pendingRow, images: this.pendingImages } : null;
			},
			commit: async () => {
				this.step('commit');
				this.rows.push(this.pendingRow!);
				this.images.push(...this.pendingImages);
				this.committed = true;
			},
			rollback: async () => {
				this.cleanup('rollback');
				this.pendingRow = undefined;
				this.pendingImages = [];
			},
		};
	}

	// LiveWriter
	async create(id: number, fields: Record<string, string>): Promise<void> {
		this.step('redis');
		this.hashes.set(id, fields);
	}
	async removeHash(id: number): Promise<void> {
		this.cleanup('removeHash');
		this.hashes.delete(id);
	}

	// EndJobScheduler
	async schedule(id: number, delayMs: number): Promise<void> {
		this.step('job');
		this.jobs.set(id, delayMs);
	}
	async removeJob(id: number): Promise<void> {
		this.cleanup('removeJob');
		this.jobs.delete(id);
	}

	// FileStore
	async save(name: string, data: Buffer): Promise<void> {
		this.files.set(name, data); // written first, so a forced failure leaves a file behind to clean up
		this.step('saveFile');
	}
	async removeFiles(names: string[]): Promise<void> {
		this.cleanup('removeFiles');
		for (const n of names) this.files.delete(n);
	}
}
