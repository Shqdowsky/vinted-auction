import {
	MAX_AUCTION_DURATION_DAYS,
	MAX_DESCRIPTION_LENGTH,
	MAX_IMAGES,
	MAX_IMAGE_BYTES,
	MAX_TITLE_LENGTH,
	MIN_INCREMENT,
	MIN_START_PRICE,
} from '@auction/shared';
import { describe, expect, it } from 'vitest';
import { formatMoney } from '../../lib/format';
import { filterImages, toLocalInputValue, validateCreateAuction, type CreateAuctionValues } from './createAuctionValidation';

const NOW = new Date('2026-12-01T10:00:00.000Z').getTime();
const DAY = 24 * 60 * 60 * 1000;

function valid(over: Partial<CreateAuctionValues> = {}): CreateAuctionValues {
	return {
		title: 'Vintage jacket',
		description: 'Nice',
		category: 'women',
		startPrice: '10',
		minIncrement: '1',
		endsAt: toLocalInputValue(new Date(NOW + 2 * DAY)),
		imageCount: 1,
		...over,
	};
}

describe('validateCreateAuction', () => {
	it('accepts valid values', () => {
		expect(validateCreateAuction(valid(), NOW)).toEqual({});
	});

	it('checks the title length against the shared limits', () => {
		expect(validateCreateAuction(valid({ title: 'ab' }), NOW).title).toMatch(/3/);
		expect(validateCreateAuction(valid({ title: 'x'.repeat(MAX_TITLE_LENGTH + 1) }), NOW).title).toBeDefined();
		expect(validateCreateAuction(valid({ title: '  ab  ' }), NOW).title).toBeDefined();
	});

	it('checks the description length', () => {
		expect(validateCreateAuction(valid({ description: '' }), NOW).description).toBeUndefined();
		expect(validateCreateAuction(valid({ description: 'x'.repeat(MAX_DESCRIPTION_LENGTH + 1) }), NOW).description).toBeDefined();
	});

	it('requires a category', () => {
		expect(validateCreateAuction(valid({ category: '' }), NOW).category).toBeDefined();
	});

	it('checks the start price and increment minimums in euros', () => {
		const e = validateCreateAuction(valid({ startPrice: '0.99', minIncrement: '0.49' }), NOW);
		expect(e.startPrice).toContain(formatMoney(MIN_START_PRICE));
		expect(e.minIncrement).toContain(formatMoney(MIN_INCREMENT));
		expect(validateCreateAuction(valid({ startPrice: '1', minIncrement: '0.50' }), NOW)).toEqual({});
	});

	it('rejects empty or malformed prices', () => {
		expect(validateCreateAuction(valid({ startPrice: '' }), NOW).startPrice).toBeDefined();
		expect(validateCreateAuction(valid({ startPrice: '1.234' }), NOW).startPrice).toBeDefined();
		expect(validateCreateAuction(valid({ minIncrement: 'abc' }), NOW).minIncrement).toBeDefined();
	});

	it('requires a valid end date in the future and within the shared maximum', () => {
		expect(validateCreateAuction(valid({ endsAt: '' }), NOW).endsAt).toBeDefined();
		expect(validateCreateAuction(valid({ endsAt: toLocalInputValue(new Date(NOW - DAY)) }), NOW).endsAt).toBeDefined();
		const tooFar = toLocalInputValue(new Date(NOW + (MAX_AUCTION_DURATION_DAYS + 1) * DAY));
		expect(validateCreateAuction(valid({ endsAt: tooFar }), NOW).endsAt).toContain(String(MAX_AUCTION_DURATION_DAYS));
	});

	it('requires 1 to MAX_IMAGES images', () => {
		expect(validateCreateAuction(valid({ imageCount: 0 }), NOW).images).toBeDefined();
		expect(validateCreateAuction(valid({ imageCount: MAX_IMAGES + 1 }), NOW).images).toBeDefined();
		expect(validateCreateAuction(valid({ imageCount: MAX_IMAGES }), NOW).images).toBeUndefined();
	});
});

function file(name: string, type: string, size = 10): File {
	const f = new File(['x'], name, { type });
	Object.defineProperty(f, 'size', { value: size });
	return f;
}

describe('filterImages', () => {
	it('keeps accepted files and gives one message per rejected file', () => {
		const good = file('a.png', 'image/png');
		const gif = file('b.gif', 'image/gif');
		const big = file('c.jpg', 'image/jpeg', MAX_IMAGE_BYTES + 1);
		const r = filterImages([], [good, gif, big]);
		expect(r.accepted).toEqual([good]);
		expect(r.errors).toHaveLength(2);
		expect(r.errors[0]).toContain('b.gif');
		expect(r.errors[1]).toContain('c.jpg');
	});

	it('rejects files beyond the maximum count', () => {
		const existing = Array.from({ length: MAX_IMAGES - 1 }, (_, i) => file(`e${i}.png`, 'image/png'));
		const a = file('a.png', 'image/png');
		const b = file('b.png', 'image/png');
		const r = filterImages(existing, [a, b]);
		expect(r.accepted).toEqual([a]);
		expect(r.errors).toHaveLength(1);
		expect(r.errors[0]).toContain('b.png');
	});
});
