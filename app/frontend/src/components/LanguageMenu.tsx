import { useCallback, useRef, useState } from 'react';
import { useDismiss } from '../hooks/useDismiss';

/** UI only: English is the one implemented language, Lithuanian is shown but disabled. */
export function LanguageMenu() {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const close = useCallback(() => setOpen(false), []);
	useDismiss(ref, open, close);

	return (
		<div className="lang" ref={ref}>
			<button type="button" className="flat-button" aria-label="Language: English" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
				EN <span className="caret" aria-hidden="true" />
			</button>
			{open && (
				<div className="menu" role="menu" aria-label="Language">
					<button type="button" role="menuitemradio" aria-checked="true" onClick={close}>English</button>
					<button type="button" role="menuitemradio" aria-checked="false" disabled>Lietuvių</button>
				</div>
			)}
		</div>
	);
}
