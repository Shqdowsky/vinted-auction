/** Name of the BullMQ queue that ends auctions (api.md section 8). */
export const END_QUEUE = 'auction-end';

/**
 * BullMQ job id for ending an auction.
 *
 * api.md 0.1.3 uses `end-auction-{id}` because BullMQ rejects `:` in custom ids.
 * Every producer and consumer must go through this function.
 */
export function endJobId(auctionId: number): string {
	return `end-auction-${auctionId}`;
}

/** Redis hash key of a live auction (api.md section 8). */
export function auctionKey(auctionId: number): string {
	return `auction:${auctionId}`;
}
