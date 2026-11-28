# Backend tasks — Phase 1: Foundation

Read first: [api.md](api.md). Build only what it says. Need a change? Ask the Team Lead, do not improvise.
Stack: Node.js + **TypeScript (strict)**, Express, Postgres, Redis, BullMQ, Socket.IO. Tests: Vitest. Package manager: npm. Indent with tabs. Source files are `.ts` (the brief's `.js` names mean `.ts`); the Lua script stays `.lua`.
Every task: write tests, run lint + typecheck (`tsc --noEmit`) + tests, report results.
Skills (superpowers plugin, via the Skill tool): use `superpowers:test-driven-development` before writing code, `superpowers:systematic-debugging` on any failure, `superpowers:verification-before-completion` before reporting "done".
Where and how you work: session in your own git worktree `app/backend` (launched with `--add-dir ../../docs --add-dir ../../status`). Create branch `feature/p1-backend` from the detached `development` before the first commit; commit in your worktree only; never merge or push. After each task append an entry to `../../status/backend.md` (format in your agent definition). Project files (`package.json`, `.env.example`, `docker-compose.yml`, `src/`) live at the worktree root.
Scope: only this phase. Later phases are given after this one is merged.

Status legend: [ ] todo · [~] in progress · [x] done

- [ ] B1.1 `docker-compose.yml` at the root of `app/backend/`: Postgres 16 and Redis 7 with named volumes, ports 5432/6379. Done when: `docker compose up -d` works.
- [ ] B1.2 Backend skeleton at the root of `app/backend/`: `src/app.ts` (Express, CORS for localhost:5173, JSON, static `/uploads`, central error handler producing `{ error, message?, details? }`), `src/config/` (env validation, pg pool, redis client), `.env.example`, `npm run dev|start|lint|test`.
- [ ] B1.3 Schema as a SQL migration (plain `.sql` file plus a tiny runner). **Use the CEO-approved schema below exactly; do not redesign it.** Ask the Team Lead if something looks wrong. Re-running must not fail (the runner tracks applied migrations). The CEO may already have created these tables by hand: the migration must work on an empty database, and the runner must handle an existing one without losing data.

```sql
CREATE TABLE users (
	id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	name          text        NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
	avatar        text,
	email         text        NOT NULL,
	password_hash text        NOT NULL,
	created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));

CREATE TABLE auctions (
	id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	seller_id     integer     NOT NULL REFERENCES users(id),
	title         text        NOT NULL CHECK (char_length(title) BETWEEN 3 AND 100),
	description   text        NOT NULL DEFAULT '',
	category      text        NOT NULL CHECK (category IN
		('women','men','kids','home','electronics','hobbies','sports')),
	start_price   integer     NOT NULL CHECK (start_price >= 100),
	min_increment integer     NOT NULL CHECK (min_increment >= 50),
	current_price integer     NOT NULL,
	ends_at       timestamptz NOT NULL,
	status        text        NOT NULL DEFAULT 'active' CHECK (status IN ('active','ended','unsold')),
	winner_id     integer     REFERENCES users(id),
	final_price   integer,
	ended_at      timestamptz,
	created_at    timestamptz NOT NULL DEFAULT now(),
	CHECK (current_price >= start_price),
	CHECK ((status = 'ended') = (winner_id IS NOT NULL AND final_price IS NOT NULL))
);
CREATE INDEX auctions_seller_status_idx ON auctions (seller_id, status);
CREATE INDEX auctions_status_ends_idx   ON auctions (status, ends_at);
CREATE INDEX auctions_winner_idx        ON auctions (winner_id) WHERE winner_id IS NOT NULL;

CREATE TABLE auction_images (
	auction_id integer NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	position   smallint NOT NULL CHECK (position >= 0),
	url        text     NOT NULL,
	PRIMARY KEY (auction_id, position)
);

CREATE TABLE bids (
	id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	auction_id integer     NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	user_id    integer     NOT NULL REFERENCES users(id),
	amount     integer     NOT NULL CHECK (amount > 0),
	created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX bids_auction_idx ON bids (auction_id, id DESC);
CREATE INDEX bids_user_idx    ON bids (user_id);

CREATE TABLE notifications (
	id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	user_id    integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	type       text        NOT NULL CHECK (type IN ('outbid','won','sold','unsold')),
	auction_id integer     NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	read       boolean     NOT NULL DEFAULT false,
	created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications (user_id, read, created_at DESC);
```
Notes: the app must lowercase emails on input; the end job (B5.1, later phase) sets `ended_at`; seed (B1.4) must insert `current_price = start_price` for auctions without bids and satisfy the `ended` CHECK.
- [ ] B1.4 Seed script (`npm run seed`): ~10 users (password `password123`), ~40 auctions across all categories and statuses, bids, placeholder images in `uploads/` (inside `app/backend/`, git-ignored). Active seeded auctions must also be written to Redis and have BullMQ end jobs. Idempotent (wipes and re-creates).
- [ ] B1.5 Auth module: `POST /auth/register`, `POST /auth/login`, `GET /auth/me`; bcrypt hashing, JWT 7d, auth middleware reusable by REST and sockets. Validation with zod (or similar) returning `validation_error`.
- [ ] B1.6 `GET /health` (not in the contract, dev only): pg + redis ping. Used by the tester's smoke test.

## Rules of engagement

- Contract mismatch or ambiguity -> message the Team Lead. Do not add fields/endpoints silently.
- Report each finished task as "B<n> done" with test output so the tester and summarizer can pick it up.
