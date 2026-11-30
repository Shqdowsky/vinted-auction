import { Link, useParams } from 'react-router-dom';
import type { AuctionDetail, AuctionStatus } from '@auction/shared';
import { BidHistory } from '../components/BidHistory';
import { BidPanel } from '../components/BidPanel';
import { CATEGORY_LABELS } from '../components/categoryLabels';
import { Countdown } from '../components/Countdown';
import { Gallery } from '../components/Gallery';
import { SellerCard } from '../components/SellerCard';
import { useGetAuctionQuery } from '../features/auctions/auctionsApi';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatDate, formatMoney } from '../lib/format';

const STATUS_LABELS: Record<AuctionStatus, string> = { active: 'Active', ended: 'Ended', unsold: 'Unsold' };

function NotFound() {
	return (
		<main className="page container">
			<div className="state">
				<h1>Auction not found</h1>
				<p>This auction does not exist or was removed.</p>
				<Link to="/auctions">Browse auctions</Link>
			</div>
		</main>
	);
}

function AuctionInfo({ auction }: { auction: AuctionDetail }) {
	return (
		<section className="auction-info" aria-label="Auction details">
			<dl className="facts">
				<dt>Status</dt>
				<dd>{STATUS_LABELS[auction.status]}</dd>
				<dt>Current price</dt>
				<dd>{formatMoney(auction.currentPrice)}</dd>
				<dt>Start price</dt>
				<dd>{formatMoney(auction.startPrice)}</dd>
				<dt>Minimum increment</dt>
				<dd>{formatMoney(auction.minIncrement)}</dd>
				{auction.status === 'active' ? (
					<>
						<dt>Time left</dt>
						<dd>
							<Countdown endsAt={auction.endsAt} />
						</dd>
						<dt>Ends</dt>
					</>
				) : (
					<dt>Ended on</dt>
				)}
				<dd>{formatDate(auction.endsAt)}</dd>
				{auction.status === 'ended' && auction.winner && (
					<>
						<dt>Winner</dt>
						<dd>
							<Link to={`/users/${auction.winner.id}`}>{auction.winner.name}</Link>
						</dd>
						{auction.finalPrice !== null && (
							<>
								<dt>Final price</dt>
								<dd>{formatMoney(auction.finalPrice)}</dd>
							</>
						)}
					</>
				)}
			</dl>
			{auction.status === 'unsold' && <p className="auction-info__note">No bids, unsold</p>}
		</section>
	);
}

export function AuctionPage() {
	const { id: rawId } = useParams();
	const validId = rawId !== undefined && /^[1-9]\d*$/.test(rawId);
	const id = validId ? Number(rawId) : 0;
	const { data: auction, error, isError, isLoading, refetch } = useGetAuctionQuery(id, { skip: !validId });

	if (!validId) return <NotFound />;
	if (isError) {
		const parsed = parseApiError(error);
		if (parsed.code === 'not_found') return <NotFound />;
		return (
			<main className="page container">
				<div className="state" role="alert">
					<p>{errorMessage(parsed)}</p>
					<button type="button" className="button button--primary" onClick={() => void refetch()}>
						Retry
					</button>
				</div>
			</main>
		);
	}
	if (isLoading || !auction) {
		return (
			<main className="page container">
				<p role="status">Loading auction…</p>
			</main>
		);
	}

	return (
		<main className="page container auction">
			<div className="auction__gallery">
				<Gallery key={auction.id} images={auction.images} title={auction.title} />
			</div>
			<div className="auction__side">
				<p className="auction__category">{CATEGORY_LABELS[auction.category]}</p>
				<h1>{auction.title}</h1>
				<AuctionInfo auction={auction} />
				<BidPanel auction={auction} />
				<SellerCard seller={auction.seller} />
			</div>
			<div className="auction__main">
				<section aria-label="Description">
					<h2>Description</h2>
					<p className="auction__description">{auction.description}</p>
				</section>
				<BidHistory auctionId={auction.id} />
			</div>
		</main>
	);
}
