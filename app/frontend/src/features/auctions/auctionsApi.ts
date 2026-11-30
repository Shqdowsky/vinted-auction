import type { AuctionDetail, AuctionDetailResponse, AuctionListQuery, AuctionSummary, Bid, Paged } from '@auction/shared';
import { api } from '../../lib/api';
import { syncClock } from '../time/timeSlice';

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
	}),
});

export const { useGetAuctionsQuery, useGetAuctionQuery, useGetAuctionBidsQuery } = auctionsApi;
