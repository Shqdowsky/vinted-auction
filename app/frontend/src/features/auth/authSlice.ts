import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { UserSelf } from '@auction/shared';

export const STORAGE_KEY = 'auction.auth';

export interface AuthState {
	user: UserSelf | null;
	token: string | null;
}

const empty: AuthState = { user: null, token: null };

export function loadAuth(): AuthState {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		if (!raw) return empty;
		const parsed = JSON.parse(raw) as Partial<AuthState>;
		if (parsed.user && typeof parsed.token === 'string') return { user: parsed.user, token: parsed.token };
	} catch {
		// corrupt or unavailable storage: start logged out
	}
	return empty;
}

export function saveAuth(state: AuthState): void {
	try {
		if (state.token && state.user) localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		else localStorage.removeItem(STORAGE_KEY);
	} catch {
		// storage unavailable: session lives in memory only
	}
}

const authSlice = createSlice({
	name: 'auth',
	initialState: empty,
	reducers: {
		setCredentials(_state, action: PayloadAction<AuthState & { user: UserSelf; token: string }>) {
			return action.payload;
		},
		loggedOut() {
			return empty;
		},
	},
});

export const { setCredentials, loggedOut } = authSlice.actions;
export const authReducer = authSlice.reducer;
