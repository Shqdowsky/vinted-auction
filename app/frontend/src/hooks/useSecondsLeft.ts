import { useEffect, useState } from 'react';

/** Whole seconds left until `until` (browser time); calls `onDone` once it has passed. */
export function useSecondsLeft(until: number | null, onDone: () => void): number {
	const [now, setNow] = useState(() => Date.now());
	const left = until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));

	useEffect(() => {
		if (until === null) return;
		const tick = () => {
			setNow(Date.now());
			if (Date.now() >= until) onDone();
		};
		tick();
		const id = setInterval(tick, 250);
		return () => clearInterval(id);
	}, [until, onDone]);

	return left;
}
