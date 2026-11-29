export const APP_NAME = 'Vinted';

/** Plain-text wordmark styled after the original (teal, italic script-like serif). */
export function Logo() {
	return (
		<span className="logo">
			<span className="logo__name">{APP_NAME}</span>
		</span>
	);
}
