import {
	AUCTION_SORTS,
	AUCTION_STATUSES,
	CATEGORIES,
	DEFAULT_AUCTION_SORT,
	DEFAULT_AUCTION_STATUS,
	type AuctionListQuery,
	type AuctionSort,
	type AuctionStatus,
} from '@auction/shared';

// The backend stores prices in an int32 column and rejects anything larger (api.md: money is integer cents).
const MAX_CENTS = 2_147_483_647;
const MAX_Q_LENGTH = 100;

function oneOf<T extends string>(list: readonly T[], value: string | null): T | undefined {
	return list.find((item) => item === value);
}

function wholeNumber(value: string | null, min: number, max: number): number | undefined {
	if (value === null || !/^\d+$/.test(value)) return undefined;
	const n = Number(value);
	return n >= min && n <= max ? n : undefined;
}

/** Newest and ending soon only make sense while an auction is running; ended and unsold ones sort by price. */
export function isSortAllowed(status: AuctionStatus, sort: AuctionSort): boolean {
	return status === 'active' || sort === 'price_asc' || sort === 'price_desc';
}

function defaultSort(status: AuctionStatus): AuctionSort {
	return status === 'active' ? DEFAULT_AUCTION_SORT : 'price_asc';
}

/** For ended/unsold, a missing or unsupported sort becomes price_asc (sent to the API explicitly). */
function withValidSort(query: AuctionListQuery): AuctionListQuery {
	const status = query.status ?? DEFAULT_AUCTION_STATUS;
	if (status !== 'active' && (!query.sort || !isSortAllowed(status, query.sort))) return { ...query, sort: 'price_asc' };
	return query;
}

/** The URL is the single source of truth: anything unknown or invalid is dropped, never sent to the API. */
export function parseAuctionQuery(params: URLSearchParams): AuctionListQuery {
	const query: AuctionListQuery = {};
	const category = oneOf(CATEGORIES, params.get('category'));
	if (category) query.category = category;
	const status = oneOf(AUCTION_STATUSES, params.get('status'));
	if (status) query.status = status;
	const q = params.get('q')?.trim().slice(0, MAX_Q_LENGTH);
	if (q) query.q = q;
	const minPrice = wholeNumber(params.get('minPrice'), 0, MAX_CENTS);
	if (minPrice !== undefined) query.minPrice = minPrice;
	const maxPrice = wholeNumber(params.get('maxPrice'), 0, MAX_CENTS);
	if (maxPrice !== undefined) query.maxPrice = maxPrice;
	const sort = oneOf(AUCTION_SORTS, params.get('sort'));
	if (sort) query.sort = sort;
	const page = wholeNumber(params.get('page'), 1, MAX_CENTS);
	if (page !== undefined) query.page = page;
	return withValidSort(query);
}

/**
 * Applies a filter change to the current URL params. Changing any filter resets the page;
 * only an explicit `page` in the patch keeps one. Default values and page 1 are left out of the URL.
 */
export function withFilters(current: URLSearchParams, patch: Partial<AuctionListQuery>): URLSearchParams {
	const merged = withValidSort({ ...parseAuctionQuery(current), ...patch });
	if (!('page' in patch)) delete merged.page;
	const next = new URLSearchParams();
	if (merged.category) next.set('category', merged.category);
	if (merged.status && merged.status !== DEFAULT_AUCTION_STATUS) next.set('status', merged.status);
	if (merged.q) next.set('q', merged.q);
	if (merged.minPrice !== undefined) next.set('minPrice', String(merged.minPrice));
	if (merged.maxPrice !== undefined) next.set('maxPrice', String(merged.maxPrice));
	if (merged.sort && merged.sort !== defaultSort(merged.status ?? DEFAULT_AUCTION_STATUS)) next.set('sort', merged.sort);
	if (merged.page && merged.page > 1) next.set('page', String(merged.page));
	return next;
}

/** "12", "12.5" or "12,50" euros -> cents. Anything else (empty, negative, 3 decimals, exponent) is null. */
export function eurosToCents(text: string): number | null {
	const match = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(text.trim());
	if (!match) return null;
	const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
	return cents <= MAX_CENTS ? cents : null;
}

/** Cents -> the string a user would type into a euro field. */
export function centsToEuros(cents: number | undefined): string {
	if (cents === undefined) return '';
	const whole = Math.floor(cents / 100);
	const rest = cents % 100;
	return rest === 0 ? String(whole) : `${whole}.${String(rest).padStart(2, '0')}`;
}
