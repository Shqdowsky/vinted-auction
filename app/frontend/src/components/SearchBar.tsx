import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';

export function SearchBar() {
	const [value, setValue] = useState('');
	const navigate = useNavigate();

	function onSubmit(e: FormEvent) {
		e.preventDefault();
		const q = value.trim();
		navigate({ pathname: '/auctions', search: q ? new URLSearchParams({ q }).toString() : '' });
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
