import type { MarkNotificationReadResponse, NotificationListResponse, ReadAllNotificationsResponse } from '@auction/shared';
import { api } from '../../lib/api';

export const notificationsApi = api.injectEndpoints({
	endpoints: (build) => ({
		/**
		 * Page 1. The argument is the logged-in user's id and only keys the cache: one user can never be shown the
		 * list of another, and `keepUnusedDataFor: 0` drops a list as soon as its bell is gone (logout, user change).
		 */
		getNotifications: build.query<NotificationListResponse, number>({
			query: () => '/notifications',
			providesTags: ['Notifications'],
			keepUnusedDataFor: 0,
		}),
		markNotificationRead: build.mutation<MarkNotificationReadResponse, number>({
			query: (id) => ({ url: `/notifications/${id}/read`, method: 'POST' }),
			invalidatesTags: ['Notifications'],
		}),
		markAllNotificationsRead: build.mutation<ReadAllNotificationsResponse, void>({
			query: () => ({ url: '/notifications/read-all', method: 'POST' }),
			invalidatesTags: ['Notifications'],
		}),
	}),
});

export const { useGetNotificationsQuery, useMarkNotificationReadMutation, useMarkAllNotificationsReadMutation } = notificationsApi;
