import { AUCTION_ROOM_PREFIX } from '@auction/shared';

export const auctionRoom = (auctionId: number): string => `${AUCTION_ROOM_PREFIX}${auctionId}`;

/** How many auction rooms a socket is in. Its own id room and the private `user:{id}` room do not count. */
export function countAuctionRooms(rooms: Iterable<string>): number {
	let n = 0;
	for (const room of rooms) if (room.startsWith(AUCTION_ROOM_PREFIX)) n++;
	return n;
}
