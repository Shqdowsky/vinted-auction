import { resolve } from 'node:path';
import * as sass from 'sass';
import { describe, expect, it } from 'vitest';

// jsdom does not lay anything out, so this guards the CSS rule that stops a 100-character title
// without spaces from scrolling the page sideways at 390px (BUG-5). The real check is scrollWidth <= innerWidth in a browser.
const css = sass.compile(resolve(process.cwd(), 'src/styles/main.scss')).css; // vitest runs from the project root

function wraps(selector: string): boolean {
	return css.split('}').some((rule) => {
		const [selectors = '', body = ''] = rule.split('{');
		return selectors.split(',').some((s) => s.trim() === selector) && /overflow-wrap:\s*anywhere/.test(body);
	});
}

describe('long unbroken text can wrap (BUG-5)', () => {
	it.each([
		'.auction h1',
		'.auction__description',
		'.auction__category',
		'.auction-card__title',
		'.auction-card__seller',
		'.bid-list__user',
		'.seller-card a',
		'.chip',
	])('%s has overflow-wrap: anywhere', (selector) => {
		expect(wraps(selector)).toBe(true);
	});
});
