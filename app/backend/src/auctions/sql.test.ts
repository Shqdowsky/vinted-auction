import { describe, expect, it } from 'vitest';
import { buildListQueries, escapeLike } from './sql';

describe('escapeLike', () => {
	it('escapes %, _ and backslash so they match literally', () => {
		expect(escapeLike('50%_off\\')).toBe('50\\%\\_off\\\\');
	});

	it('leaves other text alone', () => {
		expect(escapeLike('red jacket')).toBe('red jacket');
	});
});

describe('buildListQueries', () => {
	const base = { status: 'active', sort: 'newest', page: 1 } as const;

	it.each([
		['newest', 'a.created_at DESC, a.id DESC'],
		['ending_soon', 'a.ends_at ASC, a.id ASC'],
		['price_asc', 'a.current_price ASC, a.id ASC'],
		['price_desc', 'a.current_price DESC, a.id DESC'],
	] as const)('sorts %s with an id tie-breaker', (sort, order) => {
		expect(buildListQueries({ ...base, sort }).pageSql).toContain(`ORDER BY ${order}`);
	});

	it('binds the escaped q once for title and seller name', () => {
		const q = buildListQueries({ ...base, q: '50%' });
		expect(q.countParams).toContain('%50\\%%');
		expect(q.countSql).toMatch(/a\.title ILIKE \$\d+ ESCAPE/);
		expect(q.countSql).toMatch(/u\.name ILIKE \$\d+ ESCAPE/);
	});

	it('uses limit 20 and the right offset', () => {
		const q = buildListQueries({ ...base, page: 3 });
		expect(q.pageParams.slice(-2)).toEqual([20, 40]);
	});

	it('does not join users in the count when q is absent', () => {
		expect(buildListQueries(base).countSql).not.toContain('JOIN');
	});
});
