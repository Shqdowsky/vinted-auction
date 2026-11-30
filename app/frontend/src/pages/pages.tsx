import { useParams } from 'react-router-dom';
import { Placeholder } from '../components/Placeholder';

export const HomePage = () => <Placeholder title="All products" message="Products coming soon" />;
export const UserPage = () => <Placeholder title={`User ${useParams().id}`} />;
export const MyBidsPage = () => <Placeholder title="My bids" />;
export const MyAuctionsPage = () => <Placeholder title="My auctions" />;
export const SellPage = () => <Placeholder title="Sell" />;
