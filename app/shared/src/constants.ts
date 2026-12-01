// Mirrors api.md v0.1.3. Constants only, no logic.

export const CATEGORIES = ['women', 'men', 'kids', 'home', 'electronics', 'hobbies', 'sports'] as const;

export const AUCTION_STATUSES = ['active', 'ended', 'unsold'] as const;

export const PAGE_SIZE = 20;

// If endsAt - now <= this many seconds, a bid extends the auction by the same amount.
export const ANTI_SNIPING_SECONDS = 120;

// Max bids per user per window (env BID_RATE_LIMIT overrides the limit on the server).
export const BID_RATE_LIMIT = 5;
export const BID_RATE_WINDOW_SECONDS = 60;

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
