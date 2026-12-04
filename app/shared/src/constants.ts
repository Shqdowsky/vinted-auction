// Mirrors api.md v0.1.4. Constants only, no logic.

export const CATEGORIES = [
	'women',
	'men',
	'designer',
	'kids',
	'home',
	'electronics',
	'books_media',
	'hobbies',
	'sports',
] as const;

export const AUCTION_STATUSES = ['active', 'ended', 'unsold'] as const;

export const PAGE_SIZE = 20;

// If endsAt - now <= this many seconds, a bid extends the auction by the same amount.
export const ANTI_SNIPING_SECONDS = 120;

// Max bids per user per fixed window (env BID_RATE_LIMIT overrides the limit on the server).
// 6 per 60 s is the CEO decision of Phase 4; api.md still says 5 until the Team Lead updates it.
export const BID_RATE_LIMIT = 6;
export const BID_RATE_WINDOW_SECONDS = 60;

// POST /auctions/:id/bids: the amount column is a Postgres integer, so int32 max is the ceiling.
export const MAX_BID_AMOUNT = 2_147_483_647;

// GET /auctions sort values and defaults (api.md section 3).
export const AUCTION_SORTS = ['ending_soon', 'newest', 'price_asc', 'price_desc'] as const;
export const DEFAULT_AUCTION_SORT = 'newest';
export const DEFAULT_AUCTION_STATUS = 'active';

// POST /auctions creation limits (api.md section 3). Money in cents.
export const MIN_TITLE_LENGTH = 3;
export const MAX_TITLE_LENGTH = 100;
export const MIN_DESCRIPTION_LENGTH = 0;
export const MAX_DESCRIPTION_LENGTH = 2000;
export const MIN_START_PRICE = 100;
export const MIN_INCREMENT = 50;
export const MAX_IMAGES = 5;
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
// Multipart field name of the files.
export const IMAGE_FIELD_NAME = 'images';
// endsAt must be between now + MIN_AUCTION_SECONDS (server env, default 300) and now + this many days.
export const MAX_AUCTION_DURATION_DAYS = 14;

// Socket.IO (api.md section 7).
export const SOCKET_EVENTS = {
	auctionJoin: 'auction:join',
	auctionLeave: 'auction:leave',
	timeSync: 'time:sync',
	bidNew: 'bid:new',
	auctionEnded: 'auction:ended',
	bidOutbid: 'bid:outbid',
	notificationNew: 'notification:new',
} as const;
// Room names are `auction:{id}` (watchers of one auction) and `user:{id}` (private events of one user).
export const AUCTION_ROOM_PREFIX = 'auction:';
export const USER_ROOM_PREFIX = 'user:';
export const MAX_ROOMS_PER_SOCKET = 50;
// The server sends `time:sync` to every socket on connect and then this often.
export const TIME_SYNC_INTERVAL_SECONDS = 30;
