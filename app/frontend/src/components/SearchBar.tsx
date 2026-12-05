import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { parseAuctionQuery, withFilters } from '../features/auctions/auctionFilters';
import { useDebounced } from '../hooks/useDebounced';

const DEBOUNCE_MS = 400;

/**
 * Searches as you type, once you pause. On /auctions it keeps the other filters (and resets the page);
 * elsewhere it opens /auctions?q=. Enter searches immediately.
 */
export function SearchBar() {
	const navigate = useNavigate();
	const { pathname } = useLocation();
	const [params] = useSearchParams();
	const onAuctions = pathname === '/auctions';
	const urlQ = onAuctions ? (parseAuctionQuery(params).q ?? '') : '';

	const [value, setValue] = useState(urlQ);
	const debounced = useDebounced(value.trim(), DEBOUNCE_MS);
	const pushed = useRef(urlQ); // the q this component last wrote (or last saw) in the URL
	const latest = useRef({ onAuctions, params });
	latest.current = { onAuctions, params };

	function search(q: string) {
		const { onAuctions: here, params: current } = latest.current;
		pushed.current = q;
		if (here) navigate({ pathname: '/auctions', search: withFilters(current, { q: q || undefined }).toString() }, { replace: true });
		else navigate({ pathname: '/auctions', search: q ? new URLSearchParams({ q }).toString() : '' });
	}

	// q changed somewhere else (chip cleared, back/forward, a header link): show it in the box.
	useEffect(() => {
		if (urlQ === pushed.current) return;
		pushed.current = urlQ;
		setValue(urlQ);
	}, [urlQ]);

	// The user paused typing.
	useEffect(() => {
		if (debounced !== pushed.current) search(debounced);
	}, [debounced]); // eslint-disable-line react-hooks/exhaustive-deps -- search() reads fresh state through refs

	function onSubmit(e: FormEvent) {
		e.preventDefault();
		const q = value.trim();
		if (q !== pushed.current) search(q);
	}

	return (
		<form className="search" role="search" onSubmit={onSubmit}>
			<svg className="search__icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
				<circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.8" />
				<path d="m16 16 4.5 4.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
			</svg>
			<input type="search" className="search__input" aria-label="Search auctions" placeholder="Search for auctions" value={value} onChange={(e) => setValue(e.target.value)} />
		</form>
	);
}
