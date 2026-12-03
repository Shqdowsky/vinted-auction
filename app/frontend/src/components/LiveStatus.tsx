import { useEffect, useRef, useState } from 'react';
import { selectLiveAuction, type LiveValues } from '../features/live/liveSlice';
import { useAppSelector } from '../hooks/redux';
import { useStanding } from '../hooks/useStanding';
import { formatMoney } from '../lib/format';

const FLASH_MS = 5000;

type Values = Pick<LiveValues, 'currentPrice' | 'bidCount' | 'leaderId'>;

const STANDING_LABELS = { winning: "You're winning", outbid: 'You were outbid' } as const;

export function LeaderBadge({ auctionId, leaderId }: { auctionId: number; leaderId: number | null }) {
	const standing = useStanding(auctionId, leaderId);
	if (!standing) return null;
	return (
		<p className={`leader-badge leader-badge--${standing}`} data-testid="leader-badge">
			{STANDING_LABELS[standing]}
		</p>
	);
}

/** Reads price and standing out to screen readers when they change (not on load, and never the countdown). */
export function LiveAnnouncer({ auctionId, values }: { auctionId: number; values: Values }) {
	const standing = useStanding(auctionId, values.leaderId);
	const bids = values.bidCount === 1 ? '1 bid' : `${values.bidCount} bids`;
	const message = `Current price ${formatMoney(values.currentPrice)}, ${bids}.${standing ? ` ${STANDING_LABELS[standing]}.` : ''}`;
	const last = useRef(message);
	const [announced, setAnnounced] = useState('');

	useEffect(() => {
		if (message === last.current) return;
		last.current = message;
		setAnnounced(message);
	}, [message]);

	return (
		<div className="sr-only" aria-live="polite" aria-atomic="true" data-testid="live-announcer">
			{announced}
		</div>
	);
}

/** Shows for a few seconds after anti-sniping (or anything else) moves the end time later. */
export function TimeExtended({ auctionId }: { auctionId: number }) {
	const extendedAt = useAppSelector((s) => selectLiveAuction(s, auctionId)?.extendedAt ?? null);
	const [visible, setVisible] = useState(false);

	useEffect(() => {
		const left = extendedAt === null ? 0 : extendedAt + FLASH_MS - Date.now();
		setVisible(left > 0);
		if (left <= 0) return;
		const id = setTimeout(() => setVisible(false), left);
		return () => clearTimeout(id);
	}, [extendedAt]);

	// The region stays in the page so that its new text is announced.
	return (
		<div role="status" className="time-extended-region">
			{visible && (
				<span key={extendedAt} className="time-extended">
					Time extended
				</span>
			)}
		</div>
	);
}
