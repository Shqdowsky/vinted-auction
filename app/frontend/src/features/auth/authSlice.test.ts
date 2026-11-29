import { beforeEach, describe, expect, it } from 'vitest';
import type { UserSelf } from '@auction/shared';
import { authReducer, loadAuth, loggedOut, saveAuth, setCredentials, STORAGE_KEY } from './authSlice';

const user: UserSelf = { id: 1, name: 'Anna', avatar: null, email: 'a@example.com', createdAt: '2026-11-27T14:00:00.000Z' };

describe('authSlice', () => {
	beforeEach(() => localStorage.clear());

	it('starts logged out when storage is empty', () => {
		expect(loadAuth()).toEqual({ user: null, token: null });
	});

	it('stores user and token on setCredentials', () => {
		const state = authReducer(undefined, setCredentials({ user, token: 't1' }));
		expect(state).toEqual({ user, token: 't1' });
	});

	it('clears user and token on loggedOut', () => {
		const state = authReducer({ user, token: 't1' }, loggedOut());
		expect(state).toEqual({ user: null, token: null });
	});

	it('round-trips through localStorage', () => {
		saveAuth({ user, token: 't1' });
		expect(loadAuth()).toEqual({ user, token: 't1' });
	});

	it('removes the stored session when saving a logged-out state', () => {
		saveAuth({ user, token: 't1' });
		saveAuth({ user: null, token: null });
		expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
	});

	it('ignores corrupt storage', () => {
		localStorage.setItem(STORAGE_KEY, '{not json');
		expect(loadAuth()).toEqual({ user: null, token: null });
	});
});
