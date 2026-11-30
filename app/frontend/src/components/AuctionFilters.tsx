import { useEffect, useId, useState } from 'react';
import { AUCTION_SORTS, AUCTION_STATUSES, CATEGORIES, type AuctionListQuery, type AuctionSort, type AuctionStatus, type Category } from '@auction/shared';
import { centsToEuros, eurosToCents, isSortAllowed } from '../features/auctions/auctionFilters';
import { CATEGORY_LABELS } from './categoryLabels';

const STATUS_LABELS: Record<AuctionStatus, string> = { active: 'Active', ended: 'Ended', unsold: 'Unsold' };
const SORT_LABELS: Record<AuctionSort, string> = {
	newest: 'Newest',
	ending_soon: 'Ending soon',
	price_asc: 'Price: low to high',
	price_desc: 'Price: high to low',
};

interface PriceFieldProps {
	label: string;
	value: number | undefined;
	onCommit: (cents: number | undefined) => void;
}

/** The user types euros; the filter changes (and the URL is written) on blur or Enter, not on every keystroke. */
function PriceField({ label, value, onCommit }: PriceFieldProps) {
	const id = useId();
	const [text, setText] = useState(centsToEuros(value));

	useEffect(() => {
		setText((prev) => (eurosToCents(prev) === (value ?? null) ? prev : centsToEuros(value)));
	}, [value]);

	function commit() {
		if (text.trim() === '') return value === undefined ? undefined : onCommit(undefined);
		const cents = eurosToCents(text);
		if (cents === null) return setText(centsToEuros(value)); // invalid input: back to the applied value
		if (cents !== value) onCommit(cents);
	}

	return (
		<div className="field">
			<label htmlFor={id}>{label}</label>
			<input
				id={id}
				type="text"
				inputMode="decimal"
				value={text}
				onChange={(e) => setText(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => e.key === 'Enter' && commit()}
			/>
		</div>
	);
}

interface AuctionFiltersProps {
	query: AuctionListQuery;
	onChange: (patch: Partial<AuctionListQuery>) => void;
}

export function AuctionFilters({ query, onChange }: AuctionFiltersProps) {
	const ids = { category: useId(), status: useId(), sort: useId() };
	return (
		<div className="filters__fields">
			<div className="field">
				<label htmlFor={ids.category}>Category</label>
				<select id={ids.category} value={query.category ?? ''} onChange={(e) => onChange({ category: (e.target.value || undefined) as Category | undefined })}>
					<option value="">All categories</option>
					{CATEGORIES.map((c) => (
						<option key={c} value={c}>
							{CATEGORY_LABELS[c]}
						</option>
					))}
				</select>
			</div>
			<div className="field">
				<label htmlFor={ids.status}>Status</label>
				<select id={ids.status} value={query.status ?? 'active'} onChange={(e) => onChange({ status: e.target.value as AuctionStatus })}>
					{AUCTION_STATUSES.map((s) => (
						<option key={s} value={s}>
							{STATUS_LABELS[s]}
						</option>
					))}
				</select>
			</div>
			<PriceField label="Min price (€)" value={query.minPrice} onCommit={(minPrice) => onChange({ minPrice })} />
			<PriceField label="Max price (€)" value={query.maxPrice} onCommit={(maxPrice) => onChange({ maxPrice })} />
			<div className="field">
				<label htmlFor={ids.sort}>Sort by</label>
				<select id={ids.sort} value={query.sort ?? 'newest'} onChange={(e) => onChange({ sort: e.target.value as AuctionSort })}>
					{AUCTION_SORTS.map((s) => (
						<option key={s} value={s} disabled={!isSortAllowed(query.status ?? 'active', s)}>
							{SORT_LABELS[s]}
						</option>
					))}
				</select>
			</div>
		</div>
	);
}
