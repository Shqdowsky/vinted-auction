// Mirrors api.md v0.1.2. Constants only, no logic.

export const CATEGORIES = ['women', 'men', 'kids', 'home', 'electronics', 'hobbies', 'sports'] as const;

export const AUCTION_STATUSES = ['active', 'ended', 'unsold'] as const;

export const PAGE_SIZE = 20;

// If endsAt - now <= this many seconds, a bid extends the auction by the same amount.
export const ANTI_SNIPING_SECONDS = 120;

// Max bids per user per window (env BID_RATE_LIMIT overrides the limit on the server).
export const BID_RATE_LIMIT = 5;
export const BID_RATE_WINDOW_SECONDS = 60;
