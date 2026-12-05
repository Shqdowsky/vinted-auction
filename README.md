# Vinted Auction

A web app inspired by [Vinted](https://www.vinted.com)

## Demo
See how it works without running it locally:

▶ [Watch on YouTube]([https://www.youtube.com/watch?v=ECwOMZqGK6Y])
https://youtu.be/ECwOMZqGK6Y

> This is a personal concept project. It is not affiliated with or endorsed by Vinted.

## The idea
On Vinted, items are sold at a price set by the seller. This project proposes another way to sell: **auctions**. A seller sets a starting price and an end time, buyers compete with bids, and the highest bidder wins. It suits items whose value is hard to guess, such as designer, collectible or rare pieces.

## How it works
1. **Sell:** a logged-in user creates an auction with 1–5 photos, a category, a starting price, a minimum increment and an end time (5 minutes to 14 days ahead).
2. **Browse:** anyone can search, filter and sort auctions.
3. **Bid:** logged-in users bid on other people's auctions. Prices and countdowns update live.
4. **Late bids:** a bid in the last 2 minutes adds 2 more minutes.
5. **End:** the auction closes automatically as *sold* (to the highest bidder) or *unsold* (no bids).
6. **Notify:** users are told when they are outbid, win, sell an item or end without bids.

### Bidding rules
- The first bid must be at least the starting price; later bids at least the current price plus the minimum increment.
- You can't bid on your own auction, or again while you are already leading.
- The limit is 6 bids per user per minute.

## Architecture
```
React client ──REST + Socket.IO──> Express server ──> PostgreSQL  (permanent data)
                                         │
                                         └──────────> Redis       (live auction state,
                                                                   rate limits, BullMQ end jobs)
```
- A bid is checked and applied atomically in Redis (Lua script), then saved to PostgreSQL.
- Live events are sent after the database write succeeds.
- A background worker closes auctions when their time is up.
- Countdowns use server time, so a wrong device clock doesn't matter.

## Tech stack
| Part | Technology |
|---|---|
| Frontend | React, TypeScript, Vite, Redux Toolkit, SCSS |
| Backend | Node.js, Express, TypeScript, Socket.IO, Zod |
| Data | PostgreSQL, Redis, BullMQ |
| Tests | Vitest, Playwright |

## Project structure
```
app/
  backend/
    migrations/        SQL migrations
    src/
      auth/            registration, login, tokens
      auctions/        list, detail, create
      bids/            placing bids
      ending/          closing auctions, restart recovery
      notifications/   user notifications
      health/          health check
      socket/          live connections and events
      redis/           live state, Lua scripts, end jobs
      db/              migrations and seed
      config/          environment, connections
  frontend/
    src/
      app/             store and routes
      pages/           screens
      components/      UI parts
      features/        auctions, auth, live, notifications, time
      hooks/           shared hooks
      lib/             API client and helpers
      styles/          SCSS
  shared/              types and constants used by both sides
  testing/             API and browser tests
```

## API
Base URL: `http://localhost:4000`. Authenticated requests send `Authorization: Bearer <token>`. Money is an integer in euro cents. Lists return 20 items per page.

| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/health` | No | Server, database and Redis status |
| POST | `/auth/register` | No | Create an account (`name`, `email`, `password`) |
| POST | `/auth/login` | No | Log in and get a token |
| GET | `/auth/me` | Yes | Current user |
| GET | `/auctions` | No | List auctions. Query: `category`, `status`, `q`, `minPrice`, `maxPrice`, `sort`, `page` |
| GET | `/auctions/:id` | No | Auction details |
| POST | `/auctions` | Yes | Create an auction (multipart, `images[]`) |
| GET | `/auctions/:id/bids` | No | Bid history, newest first |
| POST | `/auctions/:id/bids` | Yes | Place a bid (`amount`) |
| GET | `/notifications` | Yes | Notifications and unread count |
| POST | `/notifications/:id/read` | Yes | Mark one as read |
| POST | `/notifications/read-all` | Yes | Mark all as read |

Uploaded images are served from `/uploads/<file>`.

Errors look like `{ "error": "<code>", "message": "...", "details": {} }`.

### Live events (Socket.IO)
| Event | Direction | Meaning |
|---|---|---|
| `auction:join` / `auction:leave` | client → server | Start or stop watching an auction |
| `time:sync` | server → client | Server time |
| `bid:new` | server → watchers | New bid, with the updated end time |
| `bid:outbid` | server → user | You were outbid |
| `auction:ended` | server → watchers | Result of the auction |
| `notification:new` | server → user | New notification |

See [DEVELOPMENT.md](DEVELOPMENT.md) for current progress.
