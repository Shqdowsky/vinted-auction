import { useRemaining } from '../hooks/useRemaining';
import { formatDate } from '../lib/format';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Remaining milliseconds -> "3d 4h", "2h 5m", "4m 9s", "42s" or "Ending…" (the server has the last word). Never negative. */
export function formatRemaining(ms: number): string {
	if (ms <= 0) return 'Ending…';
	if (ms >= DAY) return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`;
	if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MINUTE)}m`;
	if (ms >= MINUTE) return `${Math.floor(ms / MINUTE)}m ${Math.floor((ms % MINUTE) / SECOND)}s`;
	return `${Math.floor(ms / SECOND)}s`;
}

interface CountdownProps {
	endsAt: string;
}

export function Countdown({ endsAt }: CountdownProps) {
	const remaining = useRemaining(endsAt);
	const ended = remaining <= 0;

	return (
		<span className={ended ? 'countdown countdown--ended' : 'countdown'}>
			<time dateTime={endsAt}>{formatRemaining(remaining)}</time>
			<span className="sr-only">Ends {formatDate(endsAt)}</span>
		</span>
	);
}
