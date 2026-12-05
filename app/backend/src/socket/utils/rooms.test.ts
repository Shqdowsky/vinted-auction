import { describe, expect, it } from 'vitest';
import { auctionRoom, countAuctionRooms } from './rooms';

describe('rooms', () => {
	it('names the room of an auction', () => {
		expect(auctionRoom(12)).toBe('auction:12');
	});

	it('counts only auction rooms, not the socket id room or the user room', () => {
		expect(countAuctionRooms(new Set(['abc123', 'user:7', 'auction:1', 'auction:2']))).toBe(2);
		expect(countAuctionRooms(new Set())).toBe(0);
	});
});
