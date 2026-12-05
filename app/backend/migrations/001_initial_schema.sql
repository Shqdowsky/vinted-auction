-- CEO-approved schema (task-backend.md B1.3), unchanged except that each CREATE has IF NOT EXISTS
-- so the migration also succeeds on a database whose tables were created by hand, without touching data.

CREATE TABLE IF NOT EXISTS users (
	id            integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	name          text        NOT NULL CHECK (char_length(name) BETWEEN 2 AND 40),
	avatar        text,
	email         text        NOT NULL,
	password_hash text        NOT NULL,
	created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS auctions (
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
CREATE INDEX IF NOT EXISTS auctions_seller_status_idx ON auctions (seller_id, status);
CREATE INDEX IF NOT EXISTS auctions_status_ends_idx   ON auctions (status, ends_at);
CREATE INDEX IF NOT EXISTS auctions_winner_idx        ON auctions (winner_id) WHERE winner_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS auction_images (
	auction_id integer NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	position   smallint NOT NULL CHECK (position >= 0),
	url        text     NOT NULL,
	PRIMARY KEY (auction_id, position)
);

CREATE TABLE IF NOT EXISTS bids (
	id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	auction_id integer     NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	user_id    integer     NOT NULL REFERENCES users(id),
	amount     integer     NOT NULL CHECK (amount > 0),
	created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bids_auction_idx ON bids (auction_id, id DESC);
CREATE INDEX IF NOT EXISTS bids_user_idx    ON bids (user_id);

CREATE TABLE IF NOT EXISTS notifications (
	id         integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
	user_id    integer     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	type       text        NOT NULL CHECK (type IN ('outbid','won','sold','unsold')),
	auction_id integer     NOT NULL REFERENCES auctions(id) ON DELETE CASCADE,
	read       boolean     NOT NULL DEFAULT false,
	created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notifications_user_idx ON notifications (user_id, read, created_at DESC);
