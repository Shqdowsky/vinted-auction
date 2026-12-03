import { useState } from 'react';
import type { Bid, Paged } from '@auction/shared';
import { useAppSelector } from '../hooks/redux';
import { useGetAuctionBidsQuery } from '../features/auctions/auctionsApi';
import { selectLiveAuction, type LiveAuction, type LiveBid } from '../features/live/liveSlice';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatDate, formatMoney } from '../lib/format';
import { Pagination } from './Pagination';

type Row = Pick<Bid | LiveBid, 'amount' | 'createdAt' | 'user'>;

/**
 * Page 1 gets the live bids the server page does not have yet. Every accepted bid is higher than the one before,
 * so within an auction the amount identifies a bid and sorting by it is newest first.
 */
function withLiveBids(data: Paged<Bid>, live: LiveAuction | undefined): { rows: Row[]; total: number } {
	const total = Math.max(data.total, live?.values?.bidCount ?? 0);
	if (data.page !== 1 || !live) return { rows: data.items, total };
	const fresh = live.lastBids.filter((bid) => !data.items.some((item) => item.amount === bid.amount));
	const rows: Row[] = [...fresh, ...data.items].sort((a, b) => b.amount - a.amount).slice(0, data.pageSize);
	return { rows, total };
}

/** Newest first, as the API returns it; new bids appear on top as they arrive. */
export function BidHistory({ auctionId }: { auctionId: number }) {
	const [page, setPage] = useState(1);
	// Refetched on every visit and page change: bids may have arrived while nobody was watching.
	const { data, error, isError, isLoading, refetch } = useGetAuctionBidsQuery({ id: auctionId, page }, { refetchOnMountOrArgChange: true });
	const live = useAppSelector((s) => selectLiveAuction(s, auctionId));
	const shown = data && withLiveBids(data, live);

	let body;
	if (isError) {
		body = (
			<div role="alert">
				<p>{errorMessage(parseApiError(error))}</p>
				<button type="button" className="button" onClick={() => void refetch()}>
					Retry
				</button>
			</div>
		);
	} else if (isLoading || !data || !shown) {
		body = <p>Loading bids…</p>;
	} else if (shown.rows.length === 0 && shown.total === 0) {
		body = <p>No bids yet</p>;
	} else {
		body = (
			<>
				<ul className="bid-list">
					{shown.rows.map((bid) => (
						<li key={bid.amount}>
							<span className="bid-list__user">{bid.user.name}</span>
							<span className="bid-list__amount">{formatMoney(bid.amount)}</span>
							<time className="bid-list__time" dateTime={bid.createdAt}>
								{formatDate(bid.createdAt)}
							</time>
						</li>
					))}
				</ul>
				<Pagination page={data.page} pageSize={data.pageSize} total={shown.total} onChange={setPage} />
			</>
		);
	}

	return (
		<section className="bid-history" aria-label="Bid history">
			<h2>Bid history</h2>
			{body}
		</section>
	);
}
