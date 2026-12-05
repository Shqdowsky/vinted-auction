const money = new Intl.NumberFormat('en-IE', { style: 'currency', currency: 'EUR' });

/** Money is an integer in cents (api.md). Never pass floats. */
export function formatMoney(cents: number): string {
	return money.format(cents / 100);
}

/** ISO 8601 UTC string -> "27 Nov 2026" (date only, e.g. "member since"). */
export function formatDay(iso: string, opts: { timeZone?: string } = {}): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '-';
	return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: opts.timeZone }).format(date);
}

/** ISO 8601 UTC string -> "27 Nov 2026, 14:05" in the viewer's time zone (or `timeZone`). */
export function formatDate(iso: string, opts: { timeZone?: string } = {}): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return '-';
	const parts = new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
		timeZone: opts.timeZone,
	}).formatToParts(date);
	const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
	return `${get('day')} ${get('month')} ${get('year')}, ${get('hour')}:${get('minute')}`;
}
