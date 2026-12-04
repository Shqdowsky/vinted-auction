import { CATEGORIES } from '@auction/shared';
import type { AuctionStatus, Category } from '@auction/shared';

export interface SeedUser {
	name: string;
	email: string;
}

export interface SeedBid {
	userIndex: number;
	amount: number;
	createdAt: Date;
}

export interface SeedAuction {
	sellerIndex: number;
	title: string;
	description: string;
	category: Category;
	startPrice: number;
	minIncrement: number;
	currentPrice: number;
	endsAt: Date;
	status: AuctionStatus;
	winnerIndex: number | null;
	finalPrice: number | null;
	endedAt: Date | null;
	createdAt: Date;
	imageCount: number;
	bids: SeedBid[];
}

export interface SeedData {
	users: SeedUser[];
	auctions: SeedAuction[];
}

const USER_NAMES = ['Anna', 'Ben', 'Clara', 'David', 'Eva', 'Felix', 'Greta', 'Hugo', 'Ines', 'Jonas'];

const ITEMS: Record<Category, string[]> = {
	women: ['Vintage denim jacket', 'Silk scarf', 'Leather handbag', 'Wool coat'],
	men: ['Retro sneakers', 'Tweed blazer', 'Leather belt', 'Knit sweater'],
	designer: ['Designer sunglasses', 'Monogram wallet', 'Cashmere trench coat', 'Leather loafers'],
	kids: ['Wooden toy train', 'Winter overall', 'Picture book set', 'Balance bike'],
	home: ['Ceramic vase', 'Mid-century lamp', 'Linen bedding', 'Cast iron pan'],
	electronics: ['Film camera', 'Bluetooth speaker', 'Mechanical keyboard', 'Retro console'],
	books_media: ['Hardcover novel set', 'Illustrated cookbook', 'Blu-ray collection', 'Comic book bundle'],
	hobbies: ['Acoustic guitar', 'Watercolor set', 'Board game bundle', 'Vinyl records'],
	sports: ['Road bike helmet', 'Yoga mat', 'Tennis racket', 'Trail running shoes'],
};

const HOUR = 3_600_000;
const MINUTE = 60_000;

/**
 * Deterministic (no randomness) so repeated seed runs produce the same data shape.
 * Every auction obeys the api.md bidding rules, so the seeded state could have been reached
 * through the real endpoints: seller never bids, nobody outbids themselves, each bid raises
 * the price by at least minIncrement, ended = sold to the last bidder.
 */
export function generateSeed(now: Date): SeedData {
	const users: SeedUser[] = USER_NAMES.map((name) => ({ name, email: `${name.toLowerCase()}@example.com` }));
	const auctions: SeedAuction[] = [];

	for (let i = 0; i < 40; i++) {
		const category = CATEGORIES[i % CATEGORIES.length]!;
		const names = ITEMS[category];
		const sellerIndex = i % users.length;
		const startPrice = 100 + (i % 9) * 150; // 1.00 .. 13.00 EUR
		const minIncrement = 50 + (i % 4) * 50;

		// 25 active, 10 ended, 5 unsold. Each category gets at least four auctions in consecutive slots,
		// and only three slots are not active, so every category has an active auction.
		const slot = i % 8;
		const status: AuctionStatus = slot <= 4 ? 'active' : slot <= 6 ? 'ended' : 'unsold';
		const bidCount = status === 'unsold' ? 0 : status === 'ended' ? (i % 4) + 1 : i % 5;

		const endsAt =
			status === 'active'
				? new Date(now.getTime() + (slot === 0 ? 10 * MINUTE : (6 + i * 3) * HOUR))
				: new Date(now.getTime() - (2 + (i % 10)) * 24 * HOUR);
		const createdAt =
			status === 'active'
				? new Date(now.getTime() - (2 + (i % 20)) * HOUR)
				: new Date(endsAt.getTime() - 3 * 24 * HOUR);

		// Bidders cycle through everyone except the seller; consecutive picks always differ.
		const candidates = users.map((_, idx) => idx).filter((idx) => idx !== sellerIndex);
		const upper = Math.min(endsAt.getTime(), now.getTime());
		const span = upper - createdAt.getTime();
		const bids: SeedBid[] = [];
		let price = startPrice;
		for (let k = 0; k < bidCount; k++) {
			const amount = k === 0 ? startPrice : price + minIncrement + (k % 2) * 25;
			price = amount;
			bids.push({
				userIndex: candidates[(i + k) % candidates.length]!,
				amount,
				createdAt: new Date(createdAt.getTime() + Math.floor((span * (k + 1)) / (bidCount + 1))),
			});
		}
		const last = bids.at(-1);

		auctions.push({
			sellerIndex,
			title: `${names[i % names.length]!} #${i + 1}`,
			description: `Seeded ${category} item in good condition. Pickup or tracked shipping.`,
			category,
			startPrice,
			minIncrement,
			currentPrice: last ? last.amount : startPrice,
			endsAt,
			status,
			winnerIndex: status === 'ended' ? last!.userIndex : null,
			finalPrice: status === 'ended' ? last!.amount : null,
			endedAt: status === 'active' ? null : endsAt,
			createdAt,
			imageCount: 1 + (i % 3),
			bids,
		});
	}
	return { users, auctions };
}
