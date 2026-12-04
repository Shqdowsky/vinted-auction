import { http, HttpResponse } from 'msw';
import { PAGE_SIZE } from '@auction/shared';
import { API_URL } from '../lib/config';

/** For tests that render the header logged in: the bell asks for notifications, and no test may reach a real server. */
export const noNotifications = http.get(`${API_URL}/notifications`, () => HttpResponse.json({ items: [], page: 1, pageSize: PAGE_SIZE, total: 0, unreadCount: 0 }));

/** An empty auction list, for header and route tests that pass through /auctions. */
export const noAuctions = http.get(`${API_URL}/auctions`, () => HttpResponse.json({ items: [], page: 1, pageSize: PAGE_SIZE, total: 0 }));
