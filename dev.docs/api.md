# API Contract (single source of truth)

Owner: Team Lead. Backend and frontend build **only** what is here. Need a change? Ask the Team Lead; docs/api.md is updated first, then both sides are told.

Base URL: `http://localhost:4000` · Client: `http://localhost:5173` (CORS allowed for this origin only).
Version: **0.1.1** (see Changelog at the bottom).

## 0. Conventions

- JSON everywhere, except `POST /auctions` (multipart). Uploaded files are served at `GET /uploads/<file>`.
- Auth: `Authorization: Bearer <jwt>`. JWT payload `{ sub: userId }`, expires in 7 days. "Auth: yes" below means a missing/invalid token returns `401 { error: "unauthorized" }`.
- IDs are integers. Timestamps are ISO 8601 UTC strings (`2026-11-27T14:00:00.000Z`).
- **Money is an integer in cents** (EUR). `1250` = 12.50. Never floats. The client formats it.
- Error body is always `{ "error": "<code>", "message": "<human text, optional>", "details": <optional> }`. Clients switch on `error`, never on `message`.
- Pagination: `?page=1` (1-based), fixed `pageSize=20`. Paged responses: `{ items, page, pageSize, total }`.
- Categories (fixed enum): `women`, `men`, `kids`, `home`, `electronics`, `hobbies`, `sports`.
- Auction `status`: `active | ended | unsold`. `ended` = sold to a winner; `unsold` = ended with zero bids.
- Common errors for every endpoint: `400 validation_error` (`details: { field: "reason" }`), `401 unauthorized`, `404 not_found`, `500 internal_error`.

## 1. Shared shapes

```
User (public)     { id, name, avatar }                      // avatar: url or null
UserSelf          { id, name, avatar, email, createdAt }

AuctionSummary {
	id, title, category, status,
	image,                 // first image url or null
	startPrice, currentPrice, bidCount,
	endsAt,
	seller: User
}

AuctionDetail {
	id, title, description, category, status,
	images: [{ url, position }],
	startPrice, minIncrement, currentPrice, bidCount,
	endsAt, createdAt,
	leaderId,              // user id of highest bidder or null
	winner: User | null,   // only when status = ended
	finalPrice: number | null,
	seller: User & { memberSince, auctionsSold },
	serverTime             // ISO, for the countdown offset
}

Bid { id, auctionId, amount, createdAt, user: User }

Notification {
	id, type, auctionId, read, createdAt,
	auction: { id, title, image }
}
// type: outbid | won | sold | unsold
```

`currentPrice` before any bid equals `startPrice`. Live values (`currentPrice`, `bidCount`, `endsAt`, `status`, `leaderId`) come from the Redis hash while active, from Postgres once finished.

## 2. Auth

### POST /auth/register
Auth: no
```
Body:  { name, email, password }        // name 2-40 chars, valid email, password >= 8 chars
201:   { token, user: UserSelf }
409:   { error: "email_taken" }
400:   { error: "validation_error", details }
```

### POST /auth/login
Auth: no
```
Body:  { email, password }
200:   { token, user: UserSelf }
401:   { error: "invalid_credentials" }
```

### GET /auth/me
Auth: yes
```
200:   { user: UserSelf }
```

## 3. Auctions

### GET /auctions
Auth: no
```
Query: category=   one of the enum (optional)
       status=     active | ended | unsold   (default active)
       q=          case-insensitive match on auction title OR seller name
       minPrice=   cents, filters on currentPrice
       maxPrice=   cents
       sort=       ending_soon | newest | price_asc | price_desc   (default newest)
       page=
200:   { items: AuctionSummary[], page, pageSize, total }
400:   { error: "validation_error" }          // unknown category/sort/status
```
"Ending soon" in the UI = `sort=ending_soon&status=active`.

### GET /auctions/:id
Auth: no
```
200:   { auction: AuctionDetail }
404:   { error: "not_found" }
```

### POST /auctions
Auth: yes · `multipart/form-data`
```
Fields: title (3-100), description (0-2000), category (enum),
        startPrice (cents, >= 100), minIncrement (cents, >= 50),
        endsAt (ISO; between now+5min and now+14d)
Files:  images[]   1-5 files, jpeg/png/webp, max 5 MB each
201:    { auction: AuctionDetail }
400:    { error: "validation_error", details }   // includes bad endsAt, no images, bad file type/size
401:    { error: "unauthorized" }
```
Side effects: row in Postgres, `auction:{id}` hash in Redis, BullMQ delayed job `end-auction:{id}` for `endsAt`.
Dev note: min duration is read from env `MIN_AUCTION_SECONDS` (default 300) so the tester can create short auctions.

### GET /auctions/:id/bids
Auth: no
```
Query: page=
200:   { items: Bid[], page, pageSize, total }    // newest first
404:   { error: "not_found" }
```

### POST /auctions/:id/bids
Auth: yes
```
Body:  { amount }                                  // cents
201:   { bid: Bid, auction: { currentPrice, bidCount, endsAt, leaderId }, extended: boolean }
400:   { error: "bid_too_low", details: { minAmount } }
401:   { error: "unauthorized" }
403:   { error: "own_auction" }
404:   { error: "not_found" }
409:   { error: "auction_ended" }
409:   { error: "already_leading" }                // user is already the highest bidder
429:   { error: "rate_limited", details: { retryAfterSeconds } }
```
Rules (enforced atomically by the Lua script `placeBid`):
1. Auction status must be `active` and Redis time (`TIME`) < `endsAt`, else `auction_ended`.
2. `userId != sellerId`, else `own_auction`.
3. `userId != leaderId`, else `already_leading`.
4. `amount >= startPrice` when `bidCount = 0`; otherwise `amount >= currentPrice + minIncrement`. Else `bid_too_low` with `minAmount`.
5. Update the hash; **anti-sniping**: if `endsAt - now <= 120s`, `endsAt += 120s` and `extended = true`; the BullMQ end job is rescheduled.
6. Then: insert into Postgres, emit sockets (`bid:new`, `bid:outbid`; `auction:extended` is not a separate event, the new `endsAt` rides in `bid:new`).
Rate limit is checked **before** the Lua script: max **5 bids per user per 60 s** (env `BID_RATE_LIMIT`), Redis `INCR`+`EXPIRE`. Rate-limited requests do not consume a bid.

## 4. Users

### GET /users/:id
Auth: no
```
200:   { user: User & { memberSince },
         stats: { wonCount, participatedCount, activeListings, soldCount } }
```

### GET /users/:id/won
Auth: no
```
Query: page=
200:   { items: (AuctionSummary & { finalPrice, endedAt })[], page, pageSize, total }
```
Auctions where `winner_id = :id`.

### GET /users/:id/participated
Auth: no
```
Query: page=
200:   { items: (AuctionSummary & { userHighestBid, isLeading })[], page, pageSize, total }
```
Distinct auctions the user has bid on. `isLeading` is only meaningful for active auctions.

### GET /users/:id/auctions
Auth: no
```
Query: status=active | ended | unsold   (default active; "ended" returns past sold auctions)
       page=
200:   { items: (AuctionSummary & { winner: User | null, finalPrice: number | null })[], page, pageSize, total }
```

## 5. Me (current user)

### GET /me/bids
Auth: yes
```
Query: state=active | history   (default active)
       page=
200:   { items: MyBid[], page, pageSize, total }

MyBid = AuctionSummary & {
	myHighestBid,
	state: "winning" | "outbid" | "won" | "lost"
}
```
`active` -> auctions still running; `state` is `winning` or `outbid`. `history` -> finished auctions; `state` is `won` or `lost`.

### GET /me/auctions
Auth: yes
```
Query: status=active | ended | unsold   (default active)
       page=
200:   { items: (AuctionSummary & { winner: User | null, finalPrice: number | null })[], page, pageSize, total }
```

## 6. Notifications

### GET /notifications
Auth: yes
```
Query: page=
200:   { items: Notification[], page, pageSize, total, unreadCount }   // newest first
```

### POST /notifications/:id/read
Auth: yes
```
200:   { notification: Notification, unreadCount }
404:   { error: "not_found" }          // also when it belongs to another user
```

### POST /notifications/read-all
Auth: yes
```
200:   { unreadCount: 0 }
```

Notification creation (server side, persisted to Postgres, then pushed via `notification:new`):
| type | recipient | when |
|---|---|---|
| `outbid` | previous leader | a new bid replaces them as leader |
| `won` | winner | auction ends with a winner |
| `sold` | seller | auction ends with a winner |
| `unsold` | seller | auction ends with zero bids |

## 7. Socket.IO

URL `http://localhost:4000`, default path. Auth via handshake: `io(url, { auth: { token } })`. Token is optional: anonymous sockets may watch rooms but get no private events. An invalid token is rejected with connect error `unauthorized`.
On connect the server auto-joins an authenticated socket to room `user:{userId}`.

**Client -> server**
| event | payload | ack |
|---|---|---|
| `auction:join` | `{ auctionId }` | `{ ok: true, serverTime }` or `{ ok: false, error }` |
| `auction:leave` | `{ auctionId }` | `{ ok: true }` |

Joins room `auction:{id}`. The auctions grid joins each visible card (max 50 rooms per socket, else `too_many_rooms`).

**Server -> client**
| event | room | payload |
|---|---|---|
| `time:sync` | the socket, on connect and every 30 s | `{ serverTime }` (ISO) |
| `bid:new` | `auction:{id}` | `{ auctionId, amount, bidder: User, bidCount, endsAt }` |
| `auction:ended` | `auction:{id}` | `{ auctionId, winner: User \| null, finalPrice: number \| null, status: "ended" \| "unsold" }` |
| `bid:outbid` | `user:{previousLeaderId}` | `{ auctionId, title, amount, bidder: User }` |
| `notification:new` | `user:{id}` | `{ notification: Notification, unreadCount }` |

Ordering guarantee: events are emitted **after** the Postgres write succeeded. `endsAt` in `bid:new` is authoritative (it already includes anti-sniping extension).

Countdown: client keeps `offset = Date.parse(serverTime) - Date.now()` from the latest `time:sync` (or REST `serverTime`) and renders `endsAt - (Date.now() + offset)`. The client clock is never trusted.

Scaling: `@socket.io/redis-adapter` (phase 7); no contract change.

## 8. Redis keys (backend internal, for the tester's reference)

- `auction:{id}` hash: `current_price, leader_id, bid_count, ends_at (epoch ms), status, seller_id, start_price, min_increment`
- `ratelimit:bid:{userId}` counter, TTL 60 s
- BullMQ queue `auction-end`, job id `end-auction:{id}`, delayed to `ends_at`

## 9. Changelog

- 0.1.1 — Category `entertainment` removed (not a Vinted category); 7 categories remain. DB schema is fixed by the CEO, see task-backend.md B1.3.
- 0.1.0 — Initial contract. Additions beyond the brief, decided by Team Lead: `GET /me/auctions`, `POST /notifications/read-all`, `409 already_leading`, `auction:join` ack, `notification:new` event, `minPrice/maxPrice` filters, money in cents, 5 bids/min limit, fixed category enum.
