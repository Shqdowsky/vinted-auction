-- api.md v0.1.4: categories 'designer' and 'books_media' added (CEO decision).
-- Only the CHECK constraint changes. Postgres validates existing rows against the new list, which is a superset
-- of the old one, so no row is rewritten. The runner wraps this file in one transaction, so the table is never
-- visible without a category constraint.

ALTER TABLE auctions DROP CONSTRAINT auctions_category_check;
ALTER TABLE auctions ADD CONSTRAINT auctions_category_check CHECK (category IN
	('women','men','designer','kids','home','electronics','books_media','hobbies','sports'));
