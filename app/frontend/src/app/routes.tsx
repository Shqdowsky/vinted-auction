import type { RouteObject } from 'react-router-dom';
import { Layout } from '../components/Layout';
import { RequireAuth } from '../components/RequireAuth';
import { LoginPage } from '../pages/LoginPage';
import { RegisterPage } from '../pages/RegisterPage';
import { AuctionPage } from '../pages/AuctionPage';
import { AuctionsPage } from '../pages/AuctionsPage';
import { SellPage } from '../pages/SellPage';
import {
	HomePage,
	MyAuctionsPage,
	MyBidsPage,
	UserPage,
} from '../pages/pages';

export const routes: RouteObject[] = [
	{
		element: <Layout />,
		children: [
			{ path: '/', element: <HomePage /> },
			{ path: '/auctions', element: <AuctionsPage /> },
			{ path: '/auctions/:id', element: <AuctionPage /> },
			{ path: '/users/:id', element: <UserPage /> },
			{ path: '/login', element: <LoginPage /> },
			{ path: '/register', element: <RegisterPage /> },
			{
				element: <RequireAuth />,
				children: [
					{ path: '/me/bids', element: <MyBidsPage /> },
					{ path: '/me/auctions', element: <MyAuctionsPage /> },
					{ path: '/sell', element: <SellPage /> },
				],
			},
		],
	},
];
