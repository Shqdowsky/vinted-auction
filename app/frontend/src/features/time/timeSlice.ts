import { createSlice } from '@reduxjs/toolkit';

export interface ClockState {
	/** Server clock minus browser clock, in ms. The browser clock is never trusted (api.md section 7). */
	offset: number;
}

const initialState: ClockState = { offset: 0 };

const timeSlice = createSlice({
	name: 'clock',
	initialState,
	reducers: {
		syncClock: {
			// The browser time is read here, when the response arrives, so the reducer stays pure.
			prepare: (serverTime: string, now: number = Date.now()) => ({ payload: { serverTime, now } }),
			reducer(state, action: { payload: { serverTime: string; now: number } }) {
				const server = Date.parse(action.payload.serverTime);
				if (Number.isNaN(server)) return;
				state.offset = server - action.payload.now;
			},
		},
	},
});

export const { syncClock } = timeSlice.actions;
export const clockReducer = timeSlice.reducer;
