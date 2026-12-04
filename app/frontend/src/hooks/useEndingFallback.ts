import { useEffect, useRef, useState } from 'react';
import { useRemaining } from './useRemaining';

/**
 * Pauses before each try: the first after zero, the others after the try before. The server ends an auction about 2 s
 * after `endsAt`; once the first pause has passed the event counts as missed.
 */
const PAUSES_MS = [5000, 10_000, 20_000, 40_000];

/**
 * In case `auction:ended` was missed: calls `refetch` a few times, further apart each time, while an auction at zero is
 * still active. A new `endsAt` starts over.
 */
export function useEndingFallback(active: boolean, endsAt: string, refetch: () => void) {
	const waiting = useRemaining(endsAt) <= 0 && active;
	const [tried, setTried] = useState({ endsAt, count: 0 });
	const count = tried.endsAt === endsAt ? tried.count : 0;
	const latest = useRef(refetch);
	latest.current = refetch;

	useEffect(() => {
		const pause = PAUSES_MS[count];
		if (!waiting || pause === undefined) return;
		const id = setTimeout(() => {
			setTried({ endsAt, count: count + 1 });
			latest.current();
		}, pause);
		return () => clearTimeout(id);
	}, [waiting, endsAt, count]);
}
