import { Link } from 'react-router-dom';
import type { AuctionSummary } from '@auction/shared';
import { useAppSelector } from '../hooks/redux';
import { selectLiveValues } from '../features/live/liveSlice';
import { formatMoney } from '../lib/format';
import { imageUrl } from '../lib/imageUrl';
import { Countdown } from './Countdown';

const STATUS_BADGES = { ended: 'Sold', unsold: 'Unsold' } as const;

export function AuctionCard({ auction }: { auction: AuctionSummary }) {
	const badge = auction.status === 'active' ? null : STATUS_BADGES[auction.status];
	const values = useAppSelector((s) => selectLiveValues(s, auction));
	return (
		<li className="auction-grid__item">
			<Link to={`/auctions/${auction.id}`} className="auction-card">
				<span className="auction-card__media">
					{auction.image ? (
						<img className="auction-card__image" src={imageUrl(auction.image)} alt={auction.title} loading="lazy" />
					) : (
						<span className="auction-card__image--empty" aria-hidden="true" />
					)}
					{badge && <span className={`badge badge--${auction.status}`}>{badge}</span>}
				</span>
				<span className="auction-card__title">{auction.title}</span>
				<span className="auction-card__price">{formatMoney(values.currentPrice)}</span>
				<span className="auction-card__meta">
					<span>{values.bidCount === 1 ? '1 bid' : `${values.bidCount} bids`}</span>
					{auction.status === 'active' && <Countdown endsAt={values.endsAt} />}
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
