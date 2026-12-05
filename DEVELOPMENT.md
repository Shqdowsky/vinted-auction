# Development status

This file tracks where the work stands. For what the app is and how to run it, see `README.md`.

## Progress
| Phase | Scope | Branch | Merge into `development` | State |
|---|---|---|---|---|
| 1 | Foundation and auth | `feature/auth-foundation` | `a676e03` | Merged |
| 2 | Auction browsing | `feature/auction-browsing` | `d33dceb` (PR #3) | Merged |
| 3 | Create auction | `feature/create-auction` | `c828de9` (PR #4) | Merged |
| 4 | Live bidding | `feature/live-bidding` | `94eea3a` (PR #5) | Merged |
| 5 | Ending, winners, notifications | `feature/auction-ending-notifications` | `47d36d3` (PR #7) | Merged |
| Hotfix | Two new categories | none | `cf12519` (direct commit) | Committed |
| 6 | Profiles, my bids, my auctions | `feature/user-profiles` (proposed) | none | Planned |
| 7 | Polish | `feature/polish` (proposed) | none | Planned |

## Completed work

### Phase 1: Foundation and auth
- Database migrations, seed data and health check
- Register, login and current-user endpoints with JWT
- App shell, header, protected routes, login and register pages
- Vinted-style look, styled with SCSS

### Phase 2: Auction browsing
- Auction list, detail and bid history endpoints
- List page with filters, sorting, pagination and debounced search
- Detail page with gallery, seller card, history and countdown

### Phase 3: Create auction
- `POST /auctions` with image upload and cleanup on failure
- Sell form with client checks and per-field errors
- Backend split into routes, controllers and services

### Phase 4: Live bidding
- Atomic bidding with a Redis Lua script, then PostgreSQL
- Rate limit of 6 bids per user per minute
- Time extension for late bids
- Socket.IO live updates on the list and auction pages

### Phase 5: Ending, winners, notifications
- Background worker that closes auctions
- Restart recovery of live data and end jobs
- Notification endpoints, bell and outbid pop-up
- Ended, sold and unsold states, with retries if the ending event is missed
