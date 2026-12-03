import type {
	AuctionDetail,
	AuctionDetailResponse,
	AuctionListQuery,
	AuctionSummary,
	Bid,
	CreateAuctionResponse,
	Paged,
	PlaceBidRequest,
	PlaceBidResponse,
} from '@auction/shared';
import type { FetchBaseQueryMeta } from '@reduxjs/toolkit/query/react';
import { api } from '../../lib/api';
import type { AuthState } from '../auth/authSlice';
import { bidPlaced, restReceived } from '../live/liveActions';
import { syncClock, syncClockApprox } from '../time/timeSlice';

export interface AuctionBidsArg {
	id: number;
	page?: number;
}

/** Drops undefined values so only the filters that are set reach the API. */
function toParams(query: AuctionListQuery): Record<string, string | number> {
	const params: Record<string, string | number> = {};
	for (const [key, value] of Object.entries(query)) {
		if (value !== undefined && value !== '') params[key] = value;
	}
	return params;
}

/** The logged-in user, if any: the live slice needs it to notice a lost lead. */
const currentUserId = (state: unknown) => (state as { auth: AuthState }).auth.user?.id ?? null;

export const auctionsApi = api.injectEndpoints({
	endpoints: (build) => ({
		getAuctions: build.query<Paged<AuctionSummary>, AuctionListQuery>({
			query: (query) => ({ url: '/auctions', params: toParams(query) }),
			providesTags: [{ type: 'AuctionList', id: 'LIST' }],
			// The list has no serverTime, so card countdowns use the HTTP Date header. A browser only exposes it
			// cross-origin when the server sends Access-Control-Expose-Headers: Date; without it the offset stays as it was.
			async onQueryStarted(_query, { dispatch, getState, queryFulfilled }) {
				try {
					const { data, meta } = await queryFulfilled;
					dispatch(restReceived(data.items, currentUserId(getState())));
					const date = (meta as FetchBaseQueryMeta | undefined)?.response?.headers.get('Date');
					if (date) dispatch(syncClockApprox(date));
				} catch {
					// failed request: the error reaches the caller
				}
			},
		}),
		getAuction: build.query<AuctionDetail, number>({
			query: (id) => `/auctions/${id}`,
			transformResponse: (res: AuctionDetailResponse) => res.auction,
			providesTags: (_res, _err, id) => [{ type: 'Auction', id }],
			async onQueryStarted(_id, { dispatch, getState, queryFulfilled }) {
				try {
					const { data } = await queryFulfilled;
					dispatch(syncClock(data.serverTime));
					dispatch(restReceived([data], currentUserId(getState())));
				} catch {
					// failed request: keep the previous offset, the error reaches the caller
				}
			},
		}),
		getAuctionBids: build.query<Paged<Bid>, AuctionBidsArg>({
			query: ({ id, page }) => ({ url: `/auctions/${id}/bids`, params: page ? { page } : undefined }),
			providesTags: (_res, _err, { id }) => [{ type: 'Bids', id }],
		}),
		/** The answer goes straight to the live slice, so the page does not wait for `bid:new`. */
		placeBid: build.mutation<PlaceBidResponse, PlaceBidRequest & { auctionId: number }>({
			query: ({ auctionId, amount }) => ({ url: `/auctions/${auctionId}/bids`, method: 'POST', body: { amount } }),
			async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
				try {
					const { data } = await queryFulfilled;
					dispatch(bidPlaced(data));
				} catch {
					// refused bid: the error reaches the caller
				}
			},
		}),
		/** Body is multipart FormData (api.md POST /auctions); fetch adds the boundary, so no Content-Type is set here. */
		createAuction: build.mutation<AuctionDetail, FormData>({
			query: (body) => ({ url: '/auctions', method: 'POST', body }),
			transformResponse: (res: CreateAuctionResponse) => res.auction,
			invalidatesTags: [{ type: 'AuctionList', id: 'LIST' }],
		}),
	}),
});

export const { useGetAuctionsQuery, useGetAuctionQuery, useGetAuctionBidsQuery, useCreateAuctionMutation, usePlaceBidMutation } = auctionsApi;
