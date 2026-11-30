interface PaginationProps {
	page: number;
	pageSize: number;
	total: number;
	onChange: (page: number) => void;
}

/** Previous / "Page x of y" / Next. Renders nothing when everything fits on one page. */
export function Pagination({ page, pageSize, total, onChange }: PaginationProps) {
	const pages = Math.ceil(total / pageSize);
	if (pages <= 1) return null;
	return (
		<nav className="pagination" aria-label="Pagination">
			<button type="button" className="button" disabled={page <= 1} onClick={() => onChange(page - 1)}>
				Previous
			</button>
			<span className="pagination__label">
				Page {page} of {pages}
			</span>
			<button type="button" className="button" disabled={page >= pages} onClick={() => onChange(page + 1)}>
				Next
			</button>
		</nav>
	);
}
