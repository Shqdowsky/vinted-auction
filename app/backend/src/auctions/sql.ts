import { PAGE_SIZE } from '@auction/shared';
import type { AuctionSort } from '@auction/shared';
import type { ListFilters } from './types';

/** Escapes LIKE wildcards (and the escape char itself) so user text is matched literally. */
export function escapeLike(s: string): string {
	return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

// Every sort ends with the unique `id` so LIMIT/OFFSET pages never repeat or skip rows.
const ORDER_BY: Record<AuctionSort, string> = {
	newest: 'a.created_at DESC, a.id DESC',
	ending_soon: 'a.ends_at ASC, a.id ASC',
	price_asc: 'a.current_price ASC, a.id ASC',
	price_desc: 'a.current_price DESC, a.id DESC',
};

export interface ListQueries {
	countSql: string;
	countParams: unknown[];
	pageSql: string;
	pageParams: unknown[];
}

/**
 * Builds the two statements behind GET /auctions. All user input travels as bind parameters;
 * only the (enum-validated) ORDER BY text is interpolated.
 */
export function buildListQueries(f: ListFilters): ListQueries {
	const params: unknown[] = [];
	const bind = (v: unknown): string => {
		params.push(v);
		return `$${params.length}`;
	};

	const where = [`a.status = ${bind(f.status)}`];
	if (f.category) where.push(`a.category = ${bind(f.category)}`);
	if (f.minPrice !== undefined) where.push(`a.current_price >= ${bind(f.minPrice)}::int`);
	if (f.maxPrice !== undefined) where.push(`a.current_price <= ${bind(f.maxPrice)}::int`);
	if (f.q) {
		const p = bind(`%${escapeLike(f.q)}%`);
		where.push(`(a.title ILIKE ${p} ESCAPE '\\' OR u.name ILIKE ${p} ESCAPE '\\')`);
	}
	const whereSql = where.join(' AND ');

	// The seller join is needed for the count only when searching by seller name.
	const countSql = `SELECT count(*)::int AS total FROM auctions a${
		f.q ? ' JOIN users u ON u.id = a.seller_id' : ''
	} WHERE ${whereSql}`;
	const countParams = [...params];

	const limit = bind(PAGE_SIZE);
	const offset = bind((f.page - 1) * PAGE_SIZE);
	const pageSql = `SELECT a.id, a.title, a.category, a.status, a.start_price, a.current_price, a.ends_at,
		u.id AS seller_id, u.name AS seller_name, u.avatar AS seller_avatar,
		(SELECT i.url FROM auction_images i WHERE i.auction_id = a.id ORDER BY i.position LIMIT 1) AS image,
		(SELECT count(*)::int FROM bids b WHERE b.auction_id = a.id) AS bid_count
		FROM auctions a JOIN users u ON u.id = a.seller_id
		WHERE ${whereSql}
		ORDER BY ${ORDER_BY[f.sort]}
		LIMIT ${limit} OFFSET ${offset}`;

	return { countSql, countParams, pageSql, pageParams: [...params] };
}
