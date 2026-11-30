import { Link } from 'react-router-dom';
import type { AuctionDetail } from '@auction/shared';
import { formatDay } from '../lib/format';
import { imageUrl } from '../lib/imageUrl';

export function SellerCard({ seller }: { seller: AuctionDetail['seller'] }) {
	return (
		<section className="seller-card" aria-label="Seller">
			{seller.avatar ? (
				<img className="avatar avatar--large" src={imageUrl(seller.avatar)} alt={seller.name} />
			) : (
				<span className="avatar avatar--large avatar--initial" aria-hidden="true">
					{seller.name.charAt(0).toUpperCase()}
				</span>
			)}
			<div>
				<Link to={`/users/${seller.id}`}>{seller.name}</Link>
				<p>{`Member since ${formatDay(seller.memberSince)}`}</p>
				<p>{`${seller.auctionsSold} ${seller.auctionsSold === 1 ? 'auction' : 'auctions'} sold`}</p>
			</div>
		</section>
	);
}
