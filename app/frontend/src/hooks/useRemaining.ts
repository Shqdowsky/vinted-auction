import { useEffect, useState } from 'react';
import { useAppSelector } from './redux';

const SECOND = 1000;

/** Milliseconds until `endsAt`, never negative. Ticks once per second against the server clock (browser time + offset). */
export function useRemaining(endsAt: string): number {
	const offset = useAppSelector((s) => s.clock.offset);
	const [, setTick] = useState(0);
	const end = Date.parse(endsAt);
	const remaining = Number.isNaN(end) ? 0 : Math.max(0, end - (Date.now() + offset));
	const ended = remaining <= 0;

	useEffect(() => {
		if (ended) return;
		const id = setInterval(() => setTick((t) => t + 1), SECOND);
		return () => clearInterval(id);
	}, [ended, end]);

	return remaining;
}
