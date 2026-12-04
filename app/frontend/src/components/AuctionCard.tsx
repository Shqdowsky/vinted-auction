import { Link } from 'react-router-dom';
import type { AuctionSummary } from '@auction/shared';
import { useAppSelector } from '../hooks/redux';
import { auctionsApi } from '../features/auctions/auctionsApi';
import { selectLiveValues } from '../features/live/liveSlice';
import { useAuctionOutcome } from '../hooks/useAuctionOutcome';
import { useEndingFallback } from '../hooks/useEndingFallback';
import { useLiveRooms } from '../hooks/useLiveRooms';
import { formatMoney } from '../lib/format';
import { imageUrl } from '../lib/imageUrl';
import { Countdown } from './Countdown';

const STATUS_BADGES = { ended: 'Sold', unsold: 'Unsold' } as const;

export function AuctionCard({ auction: fetched }: { auction: AuctionSummary }) {
	const values = useAppSelector((s) => selectLiveValues(s, fetched));
	// For a missed `auction:ended` only this auction is fetched: a new list could take the card away.
	const [fetchOwn, own] = auctionsApi.endpoints.getAuction.useLazyQuery();
	const auction = useAuctionOutcome(fetched, own.data);
	useEndingFallback(auction.status === 'active', values.endsAt, () => void fetchOwn(fetched.id));
	const badge = auction.status === 'active' ? null : STATUS_BADGES[auction.status];
	// Each card watches its own auction, so one that ends leaves its room without the others rejoining theirs.
	useLiveRooms(auction.status === 'active' ? [auction.id] : []);
	return (
		<li className="auction-grid__item">
			<Link to={`/auctions/${auction.id}`} className={badge ? 'auction-card auction-card--over' : 'auction-card'}>
				<span className="auction-card__media">
					{auction.image ? (
						<img className="auction-card__image" src={imageUrl(auction.image)} alt={auction.title} loading="lazy" />
					) : (
						<span className="auction-card__image--empty" aria-hidden="true" />
					)}
					{badge && <span className={`badge badge--${auction.status}`}>{badge}</span>}
				</span>
				<span className="auction-card__title">{auction.title}</span>
				<span className="auction-card__price">{formatMoney(auction.finalPrice ?? values.currentPrice)}</span>
				<span className="auction-card__meta">
					<span>{values.bidCount === 1 ? '1 bid' : `${values.bidCount} bids`}</span>
					{auction.status === 'active' && <Countdown endsAt={values.endsAt} />}
					{auction.status === 'ended' && <span className="auction-card__result">Final price</span>}
					{auction.status === 'unsold' && <span className="auction-card__result">Not sold</span>}
				</span>
				<span className="auction-card__seller">{auction.seller.name}</span>
			</Link>
		</li>
	);
}

export function AuctionCardSkeleton() {
	return (
		<li className="auction-grid__item" data-testid="auction-skeleton" aria-hidden="true">
			<span className="auction-card auction-card--skeleton">
				<span className="auction-card__media skeleton" />
				<span className="skeleton skeleton--line" />
				<span className="skeleton skeleton--line skeleton--short" />
			</span>
		</li>
	);
}
