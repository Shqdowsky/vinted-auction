import { configureStore } from '@reduxjs/toolkit';
import { api } from '../lib/api';
import { authReducer, loadAuth, saveAuth } from '../features/auth/authSlice';
import { liveReducer } from '../features/live/liveSlice';
import { socketMiddleware } from '../features/live/socketMiddleware';
import { clockReducer } from '../features/time/timeSlice';

export function makeStore() {
	const store = configureStore({
		reducer: { auth: authReducer, clock: clockReducer, live: liveReducer, [api.reducerPath]: api.reducer },
		preloadedState: { auth: loadAuth() },
		middleware: (getDefault) => getDefault().concat(api.middleware, socketMiddleware),
	});
	let last = store.getState().auth;
	store.subscribe(() => {
		const current = store.getState().auth;
		if (current !== last) {
			last = current;
			saveAuth(current);
		}
	});
	return store;
}

export const store = makeStore();

export type AppStore = ReturnType<typeof makeStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];
