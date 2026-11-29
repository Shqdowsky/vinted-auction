import type { Category } from '@auction/shared';

/** Display labels, as shown on vinted.lt's category row. The values come from the fixed enum in api.md. */
export const CATEGORY_LABELS: Record<Category, string> = {
	women: 'Women',
	men: 'Men',
	kids: 'Kids',
	home: 'Home',
	electronics: 'Electronics',
	hobbies: 'Hobbies & collectables',
	sports: 'Sports',
};
