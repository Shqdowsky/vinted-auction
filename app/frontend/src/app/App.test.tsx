import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

describe('App', () => {
	afterEach(() => vi.restoreAllMocks());

	it('renders without React Router future-flag warnings', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		render(<App />);
		expect(await screen.findByRole('heading', { level: 1, name: 'All products' })).toBeInTheDocument();
		const futureWarnings = warn.mock.calls.filter((c) => String(c[0]).includes('Future Flag Warning'));
		expect(futureWarnings).toEqual([]);
	});
});
