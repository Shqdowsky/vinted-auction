import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { PAGE_SIZE, type AuctionListQuery } from '@auction/shared';
import { AuctionCard, AuctionCardSkeleton } from '../components/AuctionCard';
import { AuctionFilters, hasInvalidPriceRange } from '../components/AuctionFilters';
import { CATEGORY_LABELS } from '../components/categoryLabels';
import { Pagination } from '../components/Pagination';
import { parseAuctionQuery, withFilters } from '../features/auctions/auctionFilters';
import { useGetAuctionsQuery } from '../features/auctions/auctionsApi';
import { useLiveRooms } from '../hooks/useLiveRooms';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';

const SKELETON_COUNT = 8;

/** An active filter that is not in the filter panel (category comes from the header, q from the search box), with a clear button. */
function FilterChip({ label, clearLabel, onClear }: { label: string; clearLabel: string; onClear: () => void }) {
	return (
		<span className="chip">
			{label}
			<button type="button" className="chip__clear" aria-label={clearLabel} onClick={onClear}>
				×
			</button>
		</span>
	);
}

export function AuctionsPage() {
	const [params, setParams] = useSearchParams();
	const query = useMemo(() => parseAuctionQuery(params), [params]);
	const [filtersOpen, setFiltersOpen] = useState(false);
	const priceRangeInvalid = hasInvalidPriceRange(query);
	// Refetched on every visit and filter change: bids may have arrived while the rooms were not joined.
	const { data, error, isError, isLoading, isFetching, refetch } = useGetAuctionsQuery(query, { skip: priceRangeInvalid, refetchOnMountOrArgChange: true });
	const visible = data && !isError && !priceRangeInvalid ? data.items : [];
	useLiveRooms(visible.slice(0, PAGE_SIZE).map((a) => a.id));

	const update = (patch: Partial<AuctionListQuery>) => setParams(withFilters(params, patch));
	const changePage = (page: number) => {
		update({ page });
		window.scrollTo({ top: 0 });
	};

	let content;
	if (priceRangeInvalid) {
		content = (
			<div className="state">
				<p>Fix the price range to see auctions</p>
			</div>
		);
	} else if (isError) {
		content = (
			<div className="state" role="alert">
				<p>{errorMessage(parseApiError(error))}</p>
				<button type="button" className="button button--primary" onClick={() => void refetch()}>
					Retry
				</button>
			</div>
		);
	} else if (isLoading || !data) {
		content = (
			<ul className="auction-grid" aria-busy="true">
				{Array.from({ length: SKELETON_COUNT }, (_, i) => (
					<AuctionCardSkeleton key={i} />
				))}
			</ul>
		);
	} else if (data.items.length === 0) {
		content = (
			<div className="state">
				<p>No auctions match</p>
				<p>Try changing or clearing some filters.</p>
			</div>
		);
	} else {
		content = (
			<ul className={isFetching ? 'auction-grid auction-grid--stale' : 'auction-grid'} aria-busy={isFetching}>
				{data.items.map((a) => (
					<AuctionCard key={a.id} auction={a} />
				))}
			</ul>
		);
	}

	return (
		<main className="page container">
			<h1>Live auctions</h1>
			<button type="button" className="button filters__toggle" aria-expanded={filtersOpen} aria-controls="auction-filters" onClick={() => setFiltersOpen((o) => !o)}>
				Filters
			</button>
			<section id="auction-filters" className={filtersOpen ? 'filters filters--open' : 'filters'} aria-label="Filters">
				<AuctionFilters query={query} onChange={update} />
			</section>
			{(query.category || query.q) && (
				<p className="chips">
					{query.category && (
						<FilterChip label={`Category: ${CATEGORY_LABELS[query.category]}`} clearLabel={`Clear category "${CATEGORY_LABELS[query.category]}"`} onClear={() => update({ category: undefined })} />
					)}
					{query.q && <FilterChip label={`Search: “${query.q}”`} clearLabel={`Clear search "${query.q}"`} onClear={() => update({ q: undefined })} />}
				</p>
			)}
			{content}
			{data && !isError && !priceRangeInvalid && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={changePage} />}
		</main>
	);
}
