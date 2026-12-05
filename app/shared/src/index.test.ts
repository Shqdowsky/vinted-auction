import { describe, expect, it } from 'vitest';
import {
	ANTI_SNIPING_SECONDS,
	AUCTION_ROOM_PREFIX,
	BID_RATE_LIMIT,
	MAX_BID_AMOUNT,
	MAX_ROOMS_PER_SOCKET,
	SOCKET_EVENTS,
	TIME_SYNC_INTERVAL_SECONDS,
	USER_ROOM_PREFIX,
	BID_RATE_WINDOW_SECONDS,
	ALLOWED_IMAGE_MIME_TYPES,
	AUCTION_SORTS,
	CATEGORIES,
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TITLE_LENGTH,
	MIN_DESCRIPTION_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
	MIN_TITLE_LENGTH,
	IMAGE_FIELD_NAME,
	DEFAULT_AUCTION_SORT,
	DEFAULT_AUCTION_STATUS,
	ERROR_CODES,
	PAGE_SIZE,
} from './index';
import type {
	AuctionDetail,
	AuctionDetailResponse,
	AuctionListQuery,
	CreateAuctionFields,
	CreateAuctionResponse,
	AuctionSort,
	AuctionSummary,
	AuthResponse,
	Bid,
	BidNewPayload,
	BidOutbidPayload,
	BidTooLowDetails,
	JoinAck,
	LeaveAck,
	AuctionEndedPayload,
	MarkNotificationReadResponse,
	NotificationListResponse,
	ReadAllNotificationsResponse,
	Notification,
	NotificationNewPayload,
	PlaceBidRequest,
	PlaceBidResponse,
	RateLimitedDetails,
	TimeSyncPayload,
	ErrorBody,
	LoginRequest,
	Paged,
	RegisterRequest,
	User,
	UserSelf,
} from './index';

describe('@auction/shared constants', () => {
	it('lists the nine categories from api.md, in order', () => {
		expect([...CATEGORIES]).toEqual([
			'women',
			'men',
			'designer',
			'kids',
			'home',
			'electronics',
			'books_media',
			'hobbies',
			'sports',
		]);
	});

	it('uses page size 20, 120s anti-sniping and 6 bids per 60s (CEO decision, Phase 4)', () => {
		expect(PAGE_SIZE).toBe(20);
		expect(ANTI_SNIPING_SECONDS).toBe(120);
		expect(BID_RATE_LIMIT).toBe(6);
		expect(BID_RATE_WINDOW_SECONDS).toBe(60);
	});
});

describe('@auction/shared error codes', () => {
	it('contains exactly the codes named in api.md', () => {
		expect([...ERROR_CODES].sort()).toEqual(
			[
				'validation_error',
				'unauthorized',
				'not_found',
				'internal_error',
				'email_taken',
				'invalid_credentials',
				'bid_too_low',
				'own_auction',
				'auction_ended',
				'already_leading',
				'rate_limited',
				'too_many_rooms',
			].sort(),
		);
	});
});

describe('@auction/shared types', () => {
	it('compiles the auth shapes from api.md', () => {
		const user: User = { id: 1, name: 'Ann', avatar: null };
		const self: UserSelf = { ...user, email: 'a@b.co', createdAt: '2026-11-27T14:00:00.000Z' };
		const register: RegisterRequest = { name: 'Ann', email: 'a@b.co', password: 'password123' };
		const login: LoginRequest = { email: 'a@b.co', password: 'password123' };
		const res: AuthResponse = { token: 't', user: self };
		const err: ErrorBody = { error: 'email_taken' };
		expect([register, login, res, err].length).toBe(4);
	});
});

describe('@auction/shared auction contract', () => {
	it('lists the four sort values from api.md', () => {
		expect([...AUCTION_SORTS]).toEqual(['ending_soon', 'newest', 'price_asc', 'price_desc']);
	});

	it('defaults to status active and sort newest', () => {
		expect(DEFAULT_AUCTION_STATUS).toBe('active');
		expect(DEFAULT_AUCTION_SORT).toBe('newest');
	});

	it('compiles the auction shapes from api.md', () => {
		const seller: User = { id: 2, name: 'Bo', avatar: null };
		const summary: AuctionSummary = {
			id: 1,
			title: 'Jacket',
			category: 'men',
			status: 'active',
			image: null,
			startPrice: 500,
			currentPrice: 700,
			bidCount: 2,
			endsAt: '2026-11-27T14:00:00.000Z',
			seller,
		};
		const detail: AuctionDetail = {
			id: 1,
			title: 'Jacket',
			description: '',
			category: 'men',
			status: 'ended',
			images: [{ url: '/uploads/a.png', position: 0 }],
			startPrice: 500,
			minIncrement: 50,
			currentPrice: 700,
			bidCount: 2,
			endsAt: '2026-11-27T14:00:00.000Z',
			createdAt: '2026-11-20T14:00:00.000Z',
			leaderId: null,
			winner: seller,
			finalPrice: 700,
			seller: { ...seller, memberSince: '2026-01-01T00:00:00.000Z', auctionsSold: 3 },
			serverTime: '2026-11-27T14:00:00.000Z',
		};
		const bid: Bid = { id: 1, auctionId: 1, amount: 700, createdAt: detail.createdAt, user: seller };
		const sort: AuctionSort = 'price_asc';
		const query: AuctionListQuery = { category: 'men', status: 'active', q: 'x', minPrice: 0, maxPrice: 9, sort, page: 1 };
		const page: Paged<AuctionSummary> = { items: [summary], page: 1, pageSize: 20, total: 1 };
		const detailRes: AuctionDetailResponse = { auction: detail };
		expect([bid, query, page, detailRes].length).toBe(4);
	});
});

describe('@auction/shared create-auction limits', () => {
	it('matches POST /auctions in api.md', () => {
		expect([MIN_TITLE_LENGTH, MAX_TITLE_LENGTH]).toEqual([3, 100]);
		expect([MIN_DESCRIPTION_LENGTH, MAX_DESCRIPTION_LENGTH]).toEqual([0, 2000]);
		expect(MIN_START_PRICE).toBe(100);
		expect(MIN_INCREMENT).toBe(50);
		expect(MAX_IMAGES).toBe(5);
		expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024);
		expect([...ALLOWED_IMAGE_MIME_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/webp']);
		expect(MAX_AUCTION_DURATION_DAYS).toBe(14);
		expect(IMAGE_FIELD_NAME).toBe('images');
	});

	it('compiles the request fields and the 201 body', () => {
		const fields: CreateAuctionFields = {
			title: 'Jacket',
			description: '',
			category: 'men',
			startPrice: 100,
			minIncrement: 50,
			endsAt: '2026-11-27T14:00:00.000Z',
		};
		const res: Partial<CreateAuctionResponse> = {};
		expect([fields, res].length).toBe(2);
	});
});

describe('@auction/shared bidding and Socket.IO (api.md sections 3 and 7)', () => {
	it('has the live-bidding limits', () => {
		expect(MAX_ROOMS_PER_SOCKET).toBe(50);
		expect(TIME_SYNC_INTERVAL_SECONDS).toBe(30);
		expect(MAX_BID_AMOUNT).toBe(2_147_483_647); // int32 max: the Postgres column is integer
	});

	it('names every Socket.IO event and room prefix from api.md', () => {
		expect(SOCKET_EVENTS).toEqual({
			auctionJoin: 'auction:join',
			auctionLeave: 'auction:leave',
			timeSync: 'time:sync',
			bidNew: 'bid:new',
			auctionEnded: 'auction:ended',
			bidOutbid: 'bid:outbid',
			notificationNew: 'notification:new',
		});
		expect(AUCTION_ROOM_PREFIX).toBe('auction:');
		expect(USER_ROOM_PREFIX).toBe('user:');
	});

	it('covers every bid error with an existing error code', () => {
		for (const code of ['bid_too_low', 'own_auction', 'auction_ended', 'already_leading', 'rate_limited', 'too_many_rooms']) {
			expect(ERROR_CODES).toContain(code);
		}
	});

	it('compiles the bid request, response, error details and socket payloads', () => {
		const bidder: User = { id: 2, name: 'Bo', avatar: null };
		const req: PlaceBidRequest = { amount: 700 };
		const res: PlaceBidResponse = {
			bid: { id: 1, auctionId: 1, amount: 700, createdAt: '2026-11-27T14:00:00.000Z', user: bidder },
			auction: { currentPrice: 700, bidCount: 1, endsAt: '2026-11-27T14:00:00.000Z', leaderId: 2 },
			extended: false,
		};
		const low: BidTooLowDetails = { minAmount: 750 };
		const limited: RateLimitedDetails = { retryAfterSeconds: 10 };
		const join: JoinAck = { ok: true, serverTime: '2026-11-27T14:00:00.000Z' };
		const joinFail: JoinAck = { ok: false, error: 'too_many_rooms' };
		const leave: LeaveAck = { ok: true };
		const sync: TimeSyncPayload = { serverTime: '2026-11-27T14:00:00.000Z' };
		const bidNew: BidNewPayload = { auctionId: 1, amount: 700, bidder, bidCount: 1, endsAt: sync.serverTime };
		const outbid: BidOutbidPayload = { auctionId: 1, title: 'Jacket', amount: 700, bidder };
		const ended: AuctionEndedPayload = { auctionId: 1, winner: null, finalPrice: null, status: 'unsold' };
		const note: Notification = {
			id: 1,
			type: 'outbid',
			auctionId: 1,
			read: false,
			createdAt: sync.serverTime,
			auction: { id: 1, title: 'Jacket', image: null },
		};
		const notify: NotificationNewPayload = { notification: note, unreadCount: 1 };
		expect([req, res, low, limited, join, joinFail, leave, bidNew, outbid, ended, notify].length).toBe(11);
	});
});

describe('@auction/shared notification endpoints (api.md section 6)', () => {
	const note: Notification = {
		id: 1,
		type: 'won',
		auctionId: 3,
		read: false,
		createdAt: '2026-11-27T14:00:00.000Z',
		auction: { id: 3, title: 'Jacket', image: null },
	};

	it('GET /notifications is a paged list with unreadCount', () => {
		const list: NotificationListResponse = { items: [note], page: 1, pageSize: 20, total: 1, unreadCount: 1 };
		const paged: Paged<Notification> = list;
		// @ts-expect-error unreadCount is required
		const incomplete: NotificationListResponse = { items: [], page: 1, pageSize: 20, total: 0 };
		expect([paged, incomplete].length).toBe(2);
	});

	it('mark-read returns the notification and the new unreadCount', () => {
		const res: MarkNotificationReadResponse = { notification: { ...note, read: true }, unreadCount: 0 };
		expect(res.notification.read).toBe(true);
	});

	it('read-all always answers unreadCount 0', () => {
		const res: ReadAllNotificationsResponse = { unreadCount: 0 };
		// @ts-expect-error api.md fixes the value at 0
		const wrong: ReadAllNotificationsResponse = { unreadCount: 1 };
		expect([res, wrong].length).toBe(2);
	});
});
