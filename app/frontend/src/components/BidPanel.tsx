import type { AuctionDetail } from '@auction/shared';
import { formatMoney } from '../lib/format';

/**
 * Phase 2: display only. The minimum bid is owned by the server (api.md rule 4), so it is neither
 * computed nor hardcoded here, and this component makes no network calls. Live bidding arrives in Phase 4.
 */
export function BidPanel({ auction }: { auction: Pick<AuctionDetail, 'currentPrice' | 'minIncrement'> }) {
	return (
		<section className="bid-panel" aria-label="Place a bid">
			<dl className="facts">
				<dt>Current price</dt>
				<dd>{formatMoney(auction.currentPrice)}</dd>
				<dt>Minimum increment</dt>
				<dd>{formatMoney(auction.minIncrement)}</dd>
			</dl>
			<button type="button" className="button button--primary" disabled>
				Place bid
			</button>
			<p>Bidding opens soon</p>
		</section>
	);
}
