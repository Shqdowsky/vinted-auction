import { useEffect, useState } from 'react';

/** Returns `value` only after it has stopped changing for `delay` ms. The pending timer is cleared on change and on unmount. */
export function useDebounced<T>(value: T, delay: number): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		if (Object.is(value, debounced)) return;
		const id = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(id);
	}, [value, delay, debounced]);
	return debounced;
}
