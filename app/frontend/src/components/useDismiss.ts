import { useEffect, type RefObject } from 'react';

/** Calls `onDismiss` on Escape or a mouse press outside `ref` while `active`. */
export function useDismiss(ref: RefObject<HTMLElement | null>, active: boolean, onDismiss: () => void) {
	useEffect(() => {
		if (!active) return;
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onDismiss();
		const onClick = (e: MouseEvent) => {
			if (ref.current && !ref.current.contains(e.target as Node)) onDismiss();
		};
		document.addEventListener('keydown', onKey);
		document.addEventListener('mousedown', onClick);
		return () => {
			document.removeEventListener('keydown', onKey);
			document.removeEventListener('mousedown', onClick);
		};
	}, [ref, active, onDismiss]);
}
