import { createSlice } from '@reduxjs/toolkit';
import { PAGE_SIZE, type AuctionEndedPayload, type BidOutbidPayload, type ErrorCode, type User } from '@auction/shared';
import { loggedOut, setCredentials } from '../auth/authSlice';
import { auctionEnded, bidPlaced, bidReceived, outbidReceived, restReceived, roomJoined, roomJoinFailed, roomReleased, toastDismissed, type RestAuction } from './liveActions';

export interface LiveValues {
	currentPrice: number;
	bidCount: number;
	endsAt: string;
	/** null: no bids, or (after a list response, which has no leader) not known. */
	leaderId: number | null;
}

export interface LiveBid {
	/** Only known for bids that came from a REST answer; `bid:new` carries no id. */
	id?: number;
	bidCount: number;
	amount: number;
	createdAt: string;
	user: User;
}

export interface LiveAuction {
	/** null until a price is known (a `bid:outbid` can arrive for an auction never seen). */
	values: LiveValues | null;
	/** Newest first, one page at most. */
	lastBids: LiveBid[];
	/** Browser time of the last moment `endsAt` moved later. */
	extendedAt: number | null;
	outbid: boolean;
	/** The logged-in user's highest bid seen here; tells a late `bid:outbid` apart from a current one. */
	myBidAmount: number;
	/** The `auction:ended` of this auction, once heard. */
	ended: AuctionEndedPayload | null;
}

export interface LiveState {
	auctions: Record<number, LiveAuction>;
	/** Refused `auction:join` acks, by auction id. */
	roomErrors: Record<number, ErrorCode>;
	/** The latest `bid:outbid` still to be shown; a newer one replaces it, so they never pile up. */
	toast: BidOutbidPayload | null;
}

const initialState: LiveState = { auctions: {}, roomErrors: {}, toast: null };

function entry(state: LiveState, auctionId: number): LiveAuction {
	return (state.auctions[auctionId] ??= { values: null, lastBids: [], extendedAt: null, outbid: false, myBidAmount: 0, ended: null });
}

/** Takes over values that are not older than the known ones, noting an extension and a lost (or regained) lead. */
function applyValues(auction: LiveAuction, incoming: Omit<RestAuction, 'id'>, userId: number | null, now: number) {
	const prev = auction.values;
	if (prev && incoming.bidCount < prev.bidCount) return;
	const sameCount = prev?.bidCount === incoming.bidCount;
	const leaderId = incoming.leaderId !== undefined ? incoming.leaderId : sameCount ? prev.leaderId : null;
	if (prev && Date.parse(incoming.endsAt) > Date.parse(prev.endsAt)) auction.extendedAt = now;
	if (userId !== null) {
		if (leaderId === userId) auction.outbid = false;
		else if (leaderId !== null && prev?.leaderId === userId) auction.outbid = true;
	}
	auction.values = { currentPrice: incoming.currentPrice, bidCount: incoming.bidCount, endsAt: incoming.endsAt, leaderId };
}

/** One entry per bid count: the same bid arrives both as the REST answer and as `bid:new`. */
function addBid(auction: LiveAuction, bid: LiveBid) {
	const index = auction.lastBids.findIndex((known) => known.bidCount === bid.bidCount);
	if (index >= 0) {
		if (bid.id !== undefined) auction.lastBids[index] = bid;
		return;
	}
	auction.lastBids.push(bid);
	auction.lastBids.sort((a, b) => b.bidCount - a.bidCount);
	auction.lastBids.splice(PAGE_SIZE);
}

/** Being outbid is private to one user. */
function forgetUser(state: LiveState) {
	state.toast = null;
	for (const auction of Object.values(state.auctions)) {
		auction.outbid = false;
		auction.myBidAmount = 0;
	}
}

const liveSlice = createSlice({
	name: 'live',
	initialState,
	reducers: {},
	extraReducers: (builder) => {
		builder
			.addCase(roomJoined, (state, { payload }) => {
				delete state.roomErrors[payload];
			})
			.addCase(roomReleased, (state, { payload }) => {
				delete state.roomErrors[payload];
			})
			.addCase(roomJoinFailed, (state, { payload }) => {
				state.roomErrors[payload.auctionId] = payload.error;
			})
			.addCase(restReceived, (state, { payload: { auctions, userId, now } }) => {
				for (const auction of auctions) applyValues(entry(state, auction.id), auction, userId, now);
			})
			.addCase(bidReceived, (state, { payload: { bid, receivedAt, userId, now } }) => {
				const auction = entry(state, bid.auctionId);
				const known = auction.values;
				// A count already applied changes nothing, except naming a leader that a list response could not.
				if (!known || bid.bidCount > known.bidCount || (bid.bidCount === known.bidCount && known.leaderId === null)) {
					applyValues(auction, { currentPrice: bid.amount, bidCount: bid.bidCount, endsAt: bid.endsAt, leaderId: bid.bidder.id }, userId, now);
				}
				if (bid.bidder.id === userId) auction.myBidAmount = Math.max(auction.myBidAmount, bid.amount);
				addBid(auction, { bidCount: bid.bidCount, amount: bid.amount, createdAt: receivedAt, user: bid.bidder });
			})
			.addCase(bidPlaced, (state, { payload: { response, now } }) => {
				const { bid, auction: result } = response;
				const auction = entry(state, bid.auctionId);
				const userId = bid.user.id;
				if (!auction.values || result.bidCount > auction.values.bidCount) applyValues(auction, result, userId, now);
				// Newer values than my bid with someone else in front: beaten before the answer arrived.
				auction.outbid = auction.values!.bidCount > result.bidCount && auction.values!.leaderId !== userId;
				auction.myBidAmount = Math.max(auction.myBidAmount, bid.amount);
				addBid(auction, { id: bid.id, bidCount: result.bidCount, amount: bid.amount, createdAt: bid.createdAt, user: bid.user });
			})
			.addCase(outbidReceived, (state, { payload }) => {
				const auction = entry(state, payload.auctionId);
				if (payload.amount > auction.myBidAmount) {
					auction.outbid = true;
					state.toast = payload;
				}
			})
			.addCase(toastDismissed, (state) => {
				state.toast = null;
			})
			.addCase(auctionEnded, (state, { payload }) => {
				const auction = entry(state, payload.auctionId);
				auction.ended = payload;
				auction.outbid = false;
				// A missed last bid must not leave an older price or leader next to the result.
				if (auction.values && payload.finalPrice !== null) {
					auction.values.currentPrice = payload.finalPrice;
					auction.values.leaderId = payload.winner?.id ?? null;
				}
			})
			.addCase(loggedOut, forgetUser)
			.addCase(setCredentials, forgetUser);
	},
});

export const liveReducer = liveSlice.reducer;

type WithLive = { live: LiveState };

/**
 * Live values with a REST fallback: whichever has seen more bids. Returns one of the two existing objects, so it is
 * safe in `useSelector`.
 */
export function selectLiveValues<T extends { id: number; bidCount: number }>(state: WithLive, rest: T): LiveValues | T {
	const values = state.live.auctions[rest.id]?.values;
	return values && values.bidCount >= rest.bidCount ? values : rest;
}

export const selectLiveAuction = (state: WithLive, auctionId: number): LiveAuction | undefined => state.live.auctions[auctionId];

export const selectLiveEnded = (state: WithLive, auctionId: number): AuctionEndedPayload | null => state.live.auctions[auctionId]?.ended ?? null;

export const selectToast = (state: WithLive): BidOutbidPayload | null => state.live.toast;

export const selectIsLeading = (state: WithLive, auctionId: number, userId: number | undefined): boolean =>
	userId !== undefined && state.live.auctions[auctionId]?.values?.leaderId === userId;

export const selectWasOutbid = (state: WithLive, auctionId: number): boolean => state.live.auctions[auctionId]?.outbid ?? false;
