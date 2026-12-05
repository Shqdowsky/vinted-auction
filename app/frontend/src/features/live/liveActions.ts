import { createAction } from '@reduxjs/toolkit';
import type { AuctionEndedPayload, BidNewPayload, BidOutbidPayload, ErrorCode, PlaceBidResponse } from '@auction/shared';

/** Commands for `socketMiddleware`. */
export const liveStart = createAction('live/start');
export const liveStop = createAction('live/stop');
export const liveJoin = createAction<number>('live/join');
export const liveLeave = createAction<number>('live/leave');

/** What the socket reports; handled by `liveSlice`. */
export const roomJoined = createAction<number>('live/roomJoined');
export const roomJoinFailed = createAction<{ auctionId: number; error: ErrorCode }>('live/roomJoinFailed');
export const roomReleased = createAction<number>('live/roomReleased');

/**
 * `bid:new`. The payload has no creation time, so the arrival time on the server clock is recorded;
 * `userId` is the logged-in user, needed to notice that someone else took the lead from them.
 */
export const bidReceived = createAction('live/bidReceived', (bid: BidNewPayload, receivedAt: string, userId: number | null, now: number = Date.now()) => ({
	payload: { bid, receivedAt, userId, now },
}));

/** The live part of an auction as a REST answer has it. A list row has no `leaderId`. */
export interface RestAuction {
	id: number;
	currentPrice: number;
	bidCount: number;
	endsAt: string;
	leaderId?: number | null;
}

export const restReceived = createAction('live/restReceived', (auctions: RestAuction[], userId: number | null, now: number = Date.now()) => ({
	payload: { auctions, userId, now },
}));

/** The 201 of my own bid, applied without waiting for `bid:new`. */
export const bidPlaced = createAction('live/bidPlaced', (response: PlaceBidResponse, now: number = Date.now()) => ({
	payload: { response, now },
}));

/** `bid:outbid`. */
export const outbidReceived = createAction<BidOutbidPayload>('live/outbidReceived');
export const toastDismissed = createAction('live/toastDismissed');

/** `auction:ended`. */
export const auctionEnded = createAction<AuctionEndedPayload>('live/auctionEnded');
