import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { AuctionListQuery } from '@auction/shared';
import { AuctionCard, AuctionCardSkeleton } from '../components/AuctionCard';
import { AuctionFilters } from '../components/AuctionFilters';
import { Pagination } from '../components/Pagination';
import { parseAuctionQuery, withFilters } from '../features/auctions/auctionFilters';
import { useGetAuctionsQuery } from '../features/auctions/auctionsApi';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';

const SKELETON_COUNT = 8;

export function AuctionsPage() {
	const [params, setParams] = useSearchParams();
	const query = useMemo(() => parseAuctionQuery(params), [params]);
	const [filtersOpen, setFiltersOpen] = useState(false);
	const { data, error, isError, isLoading, isFetching, refetch } = useGetAuctionsQuery(query);

	const update = (patch: Partial<AuctionListQuery>) => setParams(withFilters(params, patch));
	const changePage = (page: number) => {
		update({ page });
		window.scrollTo({ top: 0 });
	};

	let content;
	if (isError) {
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
			{query.q && (
				<p className="chips">
					<span className="chip">
						Search: “{query.q}”
						<button type="button" className="chip__clear" aria-label={`Clear search "${query.q}"`} onClick={() => update({ q: undefined })}>
							×
						</button>
					</span>
				</p>
			)}
			{content}
			{data && !isError && <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onChange={changePage} />}
		</main>
	);
}
