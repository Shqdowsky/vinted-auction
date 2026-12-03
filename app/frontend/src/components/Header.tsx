import { Link, NavLink } from 'react-router-dom';
import { CATEGORIES } from '@auction/shared';
import { useAppSelector } from '../hooks/redux';
import { AccountMenu } from './AccountMenu';
import { CATEGORY_LABELS } from './categoryLabels';
import { LanguageMenu } from './LanguageMenu';
import { Logo } from './Logo';
import { SearchBar } from './SearchBar';

// CEO decision: there is no separate "Ending soon" link; "Live auctions" is enough and the sort select reaches ending_soon.
export function Header() {
	const user = useAppSelector((s) => s.auth.user);

	return (
		<header className="header">
			<div className="header__row container">
				<Link to="/" className="header__logo" aria-label="Vinted Auctions home">
					<Logo />
				</Link>
				<nav className="header__nav" aria-label="Main">
					<NavLink to="/" end className="flat-button">All products</NavLink>
					<NavLink to="/auctions" end className="flat-button">Live auctions</NavLink>
				</nav>
				<SearchBar />
				<div className="header__actions">
					{user && (
						<button type="button" className="flat-button flat-button--icon" aria-label="Notifications">
							<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
								<path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6Zm-2 15a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
							</svg>
						</button>
					)}
					{user ? (
						<AccountMenu user={user} />
					) : (
						<span className="auth-button">
							<Link to="/register">Sign up</Link>
							<span aria-hidden="true">|</span>
							<Link to="/login">Log in</Link>
						</span>
					)}
					<Link to="/sell" className="button button--primary">Sell now</Link>
					<LanguageMenu />
				</div>
			</div>
			<div className="header__categories-wrap">
				<nav className="header__categories container" aria-label="Categories">
					{CATEGORIES.map((c) => (
						<Link key={c} to={`/auctions?category=${c}`}>{CATEGORY_LABELS[c]}</Link>
					))}
				</nav>
			</div>
		</header>
	);
}
