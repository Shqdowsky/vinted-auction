import { describe, expect, it } from 'vitest';
import { formatDate, formatDay, formatMoney } from './format';

describe('formatDay', () => {
	it('formats an ISO timestamp as a date without a time', () => {
		expect(formatDay('2026-01-01T00:00:00.000Z', { timeZone: 'UTC' })).toBe('1 Jan 2026');
	});

	it('returns a placeholder for an invalid date', () => {
		expect(formatDay('nope')).toBe('-');
	});
});

describe('formatMoney', () => {
	it.each([
		[1250, '€12.50'],
		[0, '€0.00'],
		[5, '€0.05'],
		[100, '€1.00'],
		[123456, '€1,234.56'],
	])('formats %i cents as %s', (cents, expected) => {
		expect(formatMoney(cents)).toBe(expected);
	});

	it('formats negative amounts', () => {
		expect(formatMoney(-250)).toBe('-€2.50');
	});

	it('does not suffer from float drift', () => {
		expect(formatMoney(1005)).toBe('€10.05');
		expect(formatMoney(2999)).toBe('€29.99');
	});
});

describe('formatDate', () => {
	it('formats an ISO UTC timestamp', () => {
		expect(formatDate('2026-11-27T14:05:00.000Z', { timeZone: 'UTC' })).toBe('27 Nov 2026, 14:05');
	});

	it('renders the given time zone', () => {
		expect(formatDate('2026-11-27T23:30:00.000Z', { timeZone: 'Europe/Berlin' })).toBe('28 Nov 2026, 00:30');
	});

	it('returns an empty-safe placeholder for an invalid date', () => {
		expect(formatDate('not a date')).toBe('-');
	});
});
