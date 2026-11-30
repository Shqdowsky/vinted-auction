import { createSlice } from '@reduxjs/toolkit';

export interface ClockState {
	/** Server clock minus browser clock, in ms. The browser clock is never trusted (api.md section 7). */
	offset: number;
	/** True once the offset comes from a `serverTime` field (ms precision); false for 0 or the 1-second HTTP Date header. */
	exact: boolean;
}

const initialState: ClockState = { offset: 0, exact: false };

type SyncPayload = { payload: { serverTime: string; now: number } };

const timeSlice = createSlice({
	name: 'clock',
	initialState,
	reducers: {
		/** From a `serverTime` field (GET /auctions/:id). Always wins. */
		syncClock: {
			// The browser time is read here, when the response arrives, so the reducer stays pure.
			prepare: (serverTime: string, now: number = Date.now()) => ({ payload: { serverTime, now } }),
			reducer(state, action: SyncPayload) {
				const server = Date.parse(action.payload.serverTime);
				if (Number.isNaN(server)) return;
				state.offset = server - action.payload.now;
				state.exact = true;
			},
		},
		/** From the HTTP `Date` header of a list response (no serverTime there). Only used until an exact offset is known. */
		syncClockApprox: {
			prepare: (dateHeader: string, now: number = Date.now()) => ({ payload: { serverTime: dateHeader, now } }),
			reducer(state, action: SyncPayload) {
				if (state.exact) return;
				const server = Date.parse(action.payload.serverTime);
				if (Number.isNaN(server)) return;
				state.offset = server - action.payload.now;
			},
		},
	},
});

export const { syncClock, syncClockApprox } = timeSlice.actions;
export const clockReducer = timeSlice.reducer;
