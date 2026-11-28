import { describe, expect, it } from 'vitest';
import { CATEGORIES, ERROR_CODES, PAGE_SIZE } from '@auction/shared';
import type { UserSelf } from '@auction/shared';

describe('@auction/shared is importable from the backend', () => {
	it('resolves runtime exports and types', () => {
		const user: UserSelf = { id: 1, name: 'Ann', avatar: null, email: 'a@b.co', createdAt: '2026-11-27T14:00:00.000Z' };
		expect(user.id).toBe(1);
		expect(CATEGORIES).toHaveLength(7);
		expect(ERROR_CODES).toContain('email_taken');
		expect(PAGE_SIZE).toBe(20);
	});
});
