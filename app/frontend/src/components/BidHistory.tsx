import { useState } from 'react';
import { useGetAuctionBidsQuery } from '../features/auctions/auctionsApi';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatDate, formatMoney } from '../lib/format';
import { Pagination } from './Pagination';

/** Newest first, as the API returns it. */
export function BidHistory({ auctionId }: { auctionId: number }) {
	const [page, setPage] = useState(1);
	const { data, error, isError, isLoading, refetch } = useGetAuctionBidsQuery({ id: auctionId, page });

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
	} else if (isLoading || !data) {
		body = <p>Loading bids…</p>;
	} else if (data.total === 0) {
		body = <p>No bids yet</p>;
	} else {
		body = (
			<>
				<ul className="bid-list">
					{data.items.map((bid) => (
						<li key={bid.id}>
							<span className="bid-list__user">{bid.user.name}</span>
							<span className="bid-list__amount">{formatMoney(bid.amount)}</span>
							<time className="bid-list__time" dateTime={bid.createdAt}>
								{formatDate(bid.createdAt)}
							</time>
						</li>
					))}
				</ul>
				<Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={setPage} />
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
