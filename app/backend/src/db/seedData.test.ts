import { CATEGORIES } from '@auction/shared';
import { describe, expect, it } from 'vitest';
import { generateSeed } from './seedData';

describe('generateSeed', () => {
	const data = generateSeed(new Date('2026-12-04T12:00:00.000Z'));

	it('makes 10 users and 40 auctions: 25 active, 10 ended, 5 unsold', () => {
		expect(data.users).toHaveLength(10);
		expect(data.auctions).toHaveLength(40);
		const count = (status: string) => data.auctions.filter((a) => a.status === status).length;
		expect([count('active'), count('ended'), count('unsold')]).toEqual([25, 10, 5]);
	});

	it('gives every category at least one active auction', () => {
		const active = new Set(data.auctions.filter((a) => a.status === 'active').map((a) => a.category));
		expect([...active].sort()).toEqual([...CATEGORIES].sort());
	});

	it('gives every auction a real sample title', () => {
		for (const a of data.auctions) expect(a.title).toMatch(/^[A-Z].+ #\d+$/);
	});

	it('has sample titles for designer and books_media', () => {
		for (const category of ['designer', 'books_media']) {
			expect(data.auctions.filter((a) => a.category === category).length).toBeGreaterThanOrEqual(4);
		}
	});
});
