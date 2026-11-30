import { API_URL } from './config';

/** The API returns `/uploads/<file>` paths; prefix them with the API origin. Absolute URLs pass through. */
export function imageUrl(path: string): string {
	return /^https?:\/\//.test(path) ? path : `${API_URL}${path.startsWith('/') ? '' : '/'}${path}`;
}
