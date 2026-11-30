import { useEffect, useId, useState } from 'react';
import { AUCTION_SORTS, AUCTION_STATUSES, type AuctionListQuery, type AuctionSort, type AuctionStatus } from '@auction/shared';
import { centsToEuros, eurosToCents, isSortAllowed } from '../features/auctions/auctionFilters';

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
	/** id of the message that explains why the field is invalid, when it is. */
	errorId?: string;
}

/** The user types euros; the filter changes (and the URL is written) on blur or Enter, not on every keystroke. */
function PriceField({ label, value, onCommit, errorId }: PriceFieldProps) {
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
				aria-invalid={errorId ? true : undefined}
				aria-describedby={errorId}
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

/** Min above max can never match and the API answers 400, so the page reports it instead of sending the request. */
export const PRICE_RANGE_ERROR = 'Min price must not exceed max price';

export function hasInvalidPriceRange(query: AuctionListQuery): boolean {
	return query.minPrice !== undefined && query.maxPrice !== undefined && query.minPrice > query.maxPrice;
}

export function AuctionFilters({ query, onChange }: AuctionFiltersProps) {
	const ids = { status: useId(), sort: useId(), priceError: useId() };
	const priceError = hasInvalidPriceRange(query) ? ids.priceError : undefined;
	return (
		<>
			<div className="filters__fields">
				{/* CEO decision: no category select here. Categories are chosen only from the header row (?category= in the URL). */}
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
				<PriceField label="Min price (€)" value={query.minPrice} onCommit={(minPrice) => onChange({ minPrice })} errorId={priceError} />
				<PriceField label="Max price (€)" value={query.maxPrice} onCommit={(maxPrice) => onChange({ maxPrice })} errorId={priceError} />
				<div className="field">
					<label htmlFor={ids.sort}>Sort by</label>
					{/* Sorting is pointless while the price range is invalid (no request is made), so it is disabled. */}
					<select id={ids.sort} value={query.sort ?? 'newest'} disabled={Boolean(priceError)} onChange={(e) => onChange({ sort: e.target.value as AuctionSort })}>
						{AUCTION_SORTS.map((s) => (
							<option key={s} value={s} disabled={!isSortAllowed(query.status ?? 'active', s)}>
								{SORT_LABELS[s]}
							</option>
						))}
					</select>
				</div>
			</div>
			{/* Outside the flex row: inside it, the full-width message pushed Sort onto its own line. */}
			{priceError && (
				<p id={priceError} role="alert" className="field__error filters__error">
					{PRICE_RANGE_ERROR}
				</p>
			)}
		</>
	);
}
