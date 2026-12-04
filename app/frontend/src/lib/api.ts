import { createApi, fetchBaseQuery, type BaseQueryFn, type FetchArgs, type FetchBaseQueryError } from '@reduxjs/toolkit/query/react';
import type { AuthResponse, LoginRequest, MeResponse, RegisterRequest } from '@auction/shared';
import { loggedOut, setCredentials, type AuthState } from '../features/auth/authSlice';
import { API_URL } from './config';

const rawBaseQuery = fetchBaseQuery({
	baseUrl: API_URL,
	prepareHeaders: (headers, { getState }) => {
		const token = (getState() as { auth: AuthState }).auth.token;
		if (token) headers.set('Authorization', `Bearer ${token}`);
		return headers;
	},
});

/** Adds the Bearer header (via prepareHeaders) and clears the session when a request made with a token gets 401. */
const baseQuery: BaseQueryFn<string | FetchArgs, unknown, FetchBaseQueryError> = async (args, api, extra) => {
	const hadToken = (api.getState() as { auth: AuthState }).auth.token !== null;
	const result = await rawBaseQuery(args, api, extra);
	if (result.error?.status === 401 && hadToken) api.dispatch(loggedOut());
	return result;
};

/** Saves the session after a successful login/register; a failed request is reported to the caller, not thrown here. */
async function storeCredentials(
	_arg: unknown,
	{ dispatch, queryFulfilled }: { dispatch: (a: ReturnType<typeof setCredentials>) => unknown; queryFulfilled: Promise<{ data: AuthResponse }> },
) {
	try {
		const { data } = await queryFulfilled;
		dispatch(setCredentials(data));
	} catch {
		// the error is available to the caller through the mutation result
	}
}

export const api = createApi({
	reducerPath: 'api',
	baseQuery,
	tagTypes: ['Me', 'Auction', 'AuctionList', 'Bids', 'Notifications'],
	endpoints: (build) => ({
		register: build.mutation<AuthResponse, RegisterRequest>({
			query: (body) => ({ url: '/auth/register', method: 'POST', body }),
			onQueryStarted: storeCredentials,
		}),
		login: build.mutation<AuthResponse, LoginRequest>({
			query: (body) => ({ url: '/auth/login', method: 'POST', body }),
			onQueryStarted: storeCredentials,
		}),
		me: build.query<MeResponse, void>({
			query: () => '/auth/me',
			providesTags: ['Me'],
		}),
	}),
});

export const { useRegisterMutation, useLoginMutation, useMeQuery } = api;
