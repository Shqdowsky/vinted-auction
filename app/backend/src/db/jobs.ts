/** Name of the BullMQ queue that ends auctions (api.md section 8). */
export const END_QUEUE = 'auction-end';

/**
 * BullMQ job id for ending an auction.
 *
 * OPEN CONTRACT QUESTION: api.md section 8 says `end-auction:{id}`, but BullMQ (v6) throws
 * "Custom Id cannot contain :" for that value. Using a dash until the Team Lead decides.
 * Every producer and consumer must go through this function so the answer is a one-line change.
 */
export function endJobId(auctionId: number): string {
	return `end-auction-${auctionId}`;
}

/** Redis hash key of a live auction (api.md section 8). */
export function auctionKey(auctionId: number): string {
	return `auction:${auctionId}`;
}
