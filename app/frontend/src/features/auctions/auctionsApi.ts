import type { AuctionDetail, AuctionDetailResponse, AuctionListQuery, AuctionSummary, Bid, CreateAuctionResponse, Paged } from '@auction/shared';
import type { FetchBaseQueryMeta } from '@reduxjs/toolkit/query/react';
import { api } from '../../lib/api';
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

export const auctionsApi = api.injectEndpoints({
	endpoints: (build) => ({
		getAuctions: build.query<Paged<AuctionSummary>, AuctionListQuery>({
			query: (query) => ({ url: '/auctions', params: toParams(query) }),
			providesTags: [{ type: 'AuctionList', id: 'LIST' }],
			// The list has no serverTime, so card countdowns use the HTTP Date header. A browser only exposes it
			// cross-origin when the server sends Access-Control-Expose-Headers: Date; without it the offset stays as it was.
			async onQueryStarted(_query, { dispatch, queryFulfilled }) {
				try {
					const { meta } = await queryFulfilled;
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
			async onQueryStarted(_id, { dispatch, queryFulfilled }) {
				try {
					const { data } = await queryFulfilled;
					dispatch(syncClock(data.serverTime));
				} catch {
					// failed request: keep the previous offset, the error reaches the caller
				}
			},
		}),
		getAuctionBids: build.query<Paged<Bid>, AuctionBidsArg>({
			query: ({ id, page }) => ({ url: `/auctions/${id}/bids`, params: page ? { page } : undefined }),
			providesTags: (_res, _err, { id }) => [{ type: 'Bids', id }],
		}),
		/** Body is multipart FormData (api.md POST /auctions); fetch adds the boundary, so no Content-Type is set here. */
		createAuction: build.mutation<AuctionDetail, FormData>({
			query: (body) => ({ url: '/auctions', method: 'POST', body }),
			transformResponse: (res: CreateAuctionResponse) => res.auction,
			invalidatesTags: [{ type: 'AuctionList', id: 'LIST' }],
		}),
	}),
});

export const { useGetAuctionsQuery, useGetAuctionQuery, useGetAuctionBidsQuery, useCreateAuctionMutation } = auctionsApi;
