import { Outlet } from 'react-router-dom';
import { Header } from './Header';
import { OutbidToast } from './OutbidToast';

export function Layout() {
	return (
		<>
			<Header />
			<Outlet />
			<OutbidToast />
		</>
	);
}
