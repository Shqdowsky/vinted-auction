import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAppDispatch, useAppSelector } from '../hooks/redux';
import { toastDismissed } from '../features/live/liveActions';
import { selectToast } from '../features/live/liveSlice';
import { formatMoney } from '../lib/format';

const VISIBLE_MS = 6000;

/** The only toast of the app: you were outbid (CEO decision: the other notification types show in the bell only). */
export function OutbidToast() {
	const toast = useAppSelector(selectToast);
	const dispatch = useAppDispatch();

	useEffect(() => {
		if (!toast) return;
		const id = setTimeout(() => dispatch(toastDismissed()), VISIBLE_MS);
		return () => clearTimeout(id);
	}, [toast, dispatch]);

	// The region stays in the page so that its new text is announced (politely).
	return (
		<div className="toast-region" role="status" data-testid="toast-region">
			{toast && (
				<div key={`${toast.auctionId}-${toast.amount}`} className="toast" data-testid="outbid-toast">
					<p className="toast__text">
						You were outbid on <strong>{toast.title}</strong>: {formatMoney(toast.amount)}
					</p>
					<Link to={`/auctions/${toast.auctionId}`} onClick={() => dispatch(toastDismissed())}>
						View auction
					</Link>
					<button type="button" className="toast__dismiss" aria-label="Dismiss" onClick={() => dispatch(toastDismissed())}>
						×
					</button>
				</div>
			)}
		</div>
	);
}
