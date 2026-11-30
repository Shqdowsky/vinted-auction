import { describe, expect, it } from 'vitest';
import { centsToEuros, eurosToCents, isSortAllowed, parseAuctionQuery, withFilters } from './auctionFilters';

const parse = (qs: string) => parseAuctionQuery(new URLSearchParams(qs));

describe('parseAuctionQuery', () => {
	it('reads every valid filter', () => {
		expect(parse('category=men&status=ended&q=coat&minPrice=500&maxPrice=9000&sort=price_asc&page=3')).toEqual({
			category: 'men',
			status: 'ended',
			q: 'coat',
			minPrice: 500,
			maxPrice: 9000,
			sort: 'price_asc',
			page: 3,
		});
	});

	it('returns an empty query for an empty string', () => {
		expect(parse('')).toEqual({});
	});

	it.each([
		['category=entertainment'],
		['status=pending'],
		['sort=cheapest'],
		['minPrice=abc'],
		['minPrice=-5'],
		['minPrice=12.5'],
		['maxPrice='],
		['page=0'],
		['page=-2'],
		['page=1.5'],
		['page=abc'],
		['q='],
		['q=%20%20'],
	])('ignores the invalid value in %s', (qs) => {
		expect(parse(qs)).toEqual({});
	});

	it('keeps the valid parts when others are invalid', () => {
		expect(parse('category=bogus&sort=newest&page=x')).toEqual({ sort: 'newest' });
	});

	it('trims q', () => {
		expect(parse('q=%20coat%20')).toEqual({ q: 'coat' });
	});

	it.each(['ended', 'unsold'])('%s auctions cannot be sorted by newest or ending soon: falls back to price_asc', (status) => {
		expect(parse(`status=${status}`)).toEqual({ status, sort: 'price_asc' });
		expect(parse(`status=${status}&sort=newest`)).toEqual({ status, sort: 'price_asc' });
		expect(parse(`status=${status}&sort=ending_soon`)).toEqual({ status, sort: 'price_asc' });
		expect(parse(`status=${status}&sort=price_desc`)).toEqual({ status, sort: 'price_desc' });
	});

	it('active auctions keep every sort', () => {
		expect(parse('status=active&sort=ending_soon')).toEqual({ status: 'active', sort: 'ending_soon' });
		expect(parse('sort=newest')).toEqual({ sort: 'newest' });
	});
});

describe('isSortAllowed', () => {
	it.each([
		['active', 'newest', true],
		['active', 'ending_soon', true],
		['ended', 'newest', false],
		['unsold', 'ending_soon', false],
		['ended', 'price_asc', true],
		['unsold', 'price_desc', true],
	] as const)('%s + %s -> %s', (status, sort, allowed) => {
		expect(isSortAllowed(status, sort)).toBe(allowed);
	});
});

describe('withFilters and finished statuses', () => {
	it('switching to ended replaces an unsupported sort (price_asc is the default there, so it is not written)', () => {
		const next = withFilters(new URLSearchParams('sort=ending_soon&category=men'), { status: 'ended' });
		expect(Object.fromEntries(next)).toEqual({ category: 'men', status: 'ended' });
		expect(parseAuctionQuery(next).sort).toBe('price_asc');
	});

	it('keeps price_desc when switching to ended', () => {
		const next = withFilters(new URLSearchParams('sort=price_desc'), { status: 'ended' });
		expect(Object.fromEntries(next)).toEqual({ status: 'ended', sort: 'price_desc' });
	});

	it('writes price_asc on active because it is not the default there', () => {
		const next = withFilters(new URLSearchParams('status=ended'), { status: 'active' });
		expect(Object.fromEntries(next)).toEqual({ sort: 'price_asc' });
	});

	it('ignores a newest sort requested for an ended auction', () => {
		const next = withFilters(new URLSearchParams('status=ended'), { sort: 'newest' });
		expect(Object.fromEntries(next)).toEqual({ status: 'ended' });
	});
});

describe('withFilters', () => {
	it('writes a changed filter and resets page to 1 (page removed)', () => {
		const next = withFilters(new URLSearchParams('category=men&page=4'), { status: 'ended' });
		expect(Object.fromEntries(next)).toEqual({ category: 'men', status: 'ended' });
	});

	it('keeps an explicit page change', () => {
		const next = withFilters(new URLSearchParams('category=men'), { page: 3 });
		expect(Object.fromEntries(next)).toEqual({ category: 'men', page: '3' });
	});

	it('drops default values and page 1', () => {
		const next = withFilters(new URLSearchParams('status=ended&sort=price_asc'), { status: 'active', sort: 'newest', page: 1 });
		expect(next.toString()).toBe('');
	});

	it('removes a filter set to undefined', () => {
		const next = withFilters(new URLSearchParams('q=coat&category=men'), { q: undefined });
		expect(Object.fromEntries(next)).toEqual({ category: 'men' });
	});

	it('discards invalid values already in the URL', () => {
		const next = withFilters(new URLSearchParams('category=bogus&sort=price_asc'), { status: 'unsold' });
		expect(Object.fromEntries(next)).toEqual({ status: 'unsold' }); // price_asc is the default sort for unsold
	});
});

describe('euros and cents', () => {
	it.each([
		['12', 1200],
		['12.5', 1250],
		['12,50', 1250],
		['0', 0],
		[' 7.05 ', 705],
	])('%s -> %i cents', (text, cents) => {
		expect(eurosToCents(text)).toBe(cents);
	});

	it.each([[''], ['abc'], ['-1'], ['1.234'], ['1e3']])('rejects %j', (text) => {
		expect(eurosToCents(text)).toBeNull();
	});

	it('formats cents back to an editable euro string', () => {
		expect(centsToEuros(1250)).toBe('12.50');
		expect(centsToEuros(1200)).toBe('12');
		expect(centsToEuros(undefined)).toBe('');
	});
});
