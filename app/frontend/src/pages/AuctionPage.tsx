import { Link, useParams } from 'react-router-dom';
import type { AuctionDetail, AuctionStatus } from '@auction/shared';
import { BidHistory } from '../components/BidHistory';
import { BidPanel } from '../components/BidPanel';
import { CATEGORY_LABELS } from '../components/categoryLabels';
import { Countdown } from '../components/Countdown';
import { Gallery } from '../components/Gallery';
import { LeaderBadge, LiveAnnouncer, TimeExtended } from '../components/LiveStatus';
import { SellerCard } from '../components/SellerCard';
import { useAppSelector } from '../hooks/redux';
import { useGetAuctionQuery } from '../features/auctions/auctionsApi';
import { useAuctionOutcome } from '../hooks/useAuctionOutcome';
import { useEndedRefresh } from '../hooks/useEndedRefresh';
import { useEndingFallback } from '../hooks/useEndingFallback';
import { selectLiveValues, type LiveValues } from '../features/live/liveSlice';
import { useLiveRooms } from '../hooks/useLiveRooms';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatDate, formatMoney } from '../lib/format';

const STATUS_LABELS: Record<AuctionStatus, string> = { active: 'Active', ended: 'Ended', unsold: 'Unsold' };
const RESULT_BADGES = { ended: 'Sold', unsold: 'Unsold' } as const;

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

function AuctionInfo({ auction, values }: { auction: AuctionDetail; values: Pick<LiveValues, 'currentPrice' | 'bidCount' | 'endsAt'> }) {
	return (
		<section className="auction-info" aria-label="Auction details">
			<dl className="facts">
				<dt>Status</dt>
				<dd>{STATUS_LABELS[auction.status]}</dd>
				<dt>Current price</dt>
				<dd>{formatMoney(values.currentPrice)}</dd>
				<dt>Bids</dt>
				<dd>{values.bidCount}</dd>
				<dt>Start price</dt>
				<dd>{formatMoney(auction.startPrice)}</dd>
				<dt>Minimum increment</dt>
				<dd>{formatMoney(auction.minIncrement)}</dd>
				{auction.status === 'active' ? (
					<>
						<dt>Time left</dt>
						<dd>
							<Countdown endsAt={values.endsAt} />
						</dd>
						<dt>Ends</dt>
					</>
				) : (
					<dt>Ended on</dt>
				)}
				<dd>{formatDate(values.endsAt)}</dd>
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

function AuctionView({ auction: fetched, refetch }: { auction: AuctionDetail; refetch: () => void }) {
	const values = useAppSelector((s) => selectLiveValues(s, fetched));
	const auction = useAuctionOutcome(fetched);
	useEndedRefresh(fetched);
	useEndingFallback(auction.status === 'active', values.endsAt, refetch);
	const standing = { status: auction.status, leaderId: values.leaderId, winnerId: auction.winner?.id ?? null };

	return (
		<main className={auction.status === 'active' ? 'page container auction' : 'page container auction auction--over'}>
			<div className="auction__gallery">
				<Gallery key={auction.id} images={auction.images} title={auction.title} />
			</div>
			<div className="auction__side">
				<p className="auction__category">{CATEGORY_LABELS[auction.category]}</p>
				<h1>{auction.title}</h1>
				{auction.status !== 'active' && (
					<p className={`status-badge status-badge--${auction.status}`} data-testid="status-badge">
						{RESULT_BADGES[auction.status]}
					</p>
				)}
				<LeaderBadge auctionId={auction.id} {...standing} />
				<TimeExtended key={`extended-${auction.id}`} auctionId={auction.id} />
				<AuctionInfo auction={auction} values={values} />
				<BidPanel key={`bid-${auction.id}`} auction={auction} />
				<SellerCard seller={auction.seller} />
				<LiveAnnouncer key={`announcer-${auction.id}`} auctionId={auction.id} values={values} winnerName={auction.winner?.name ?? null} {...standing} />
			</div>
			<div className="auction__main">
				<section aria-label="Description">
					<h2>Description</h2>
					<p className="auction__description">{auction.description}</p>
				</section>
				<BidHistory key={auction.id} auctionId={auction.id} />
			</div>
		</main>
	);
}

export function AuctionPage() {
	const { id: rawId } = useParams();
	const validId = rawId !== undefined && /^[1-9]\d*$/.test(rawId);
	const id = validId ? Number(rawId) : 0;
	// Refetched on every visit: bids may have arrived while the room was not joined.
	const { data: auction, error, isError, isLoading, refetch } = useGetAuctionQuery(id, { skip: !validId, refetchOnMountOrArgChange: true });
	useLiveRooms(validId ? [id] : []);

	if (!validId) return <NotFound />;
	// A failed refetch of an auction that is already on screen keeps it there; the next event or visit brings it up to date.
	if (isError && (!auction || parseApiError(error).code === 'not_found')) {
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

	return <AuctionView key={auction.id} auction={auction} refetch={refetch} />;
}
