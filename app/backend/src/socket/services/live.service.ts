import { MAX_ROOMS_PER_SOCKET } from '@auction/shared';
import type { JoinAck } from '@auction/shared';
import { authenticateToken } from '../../auth/token';
import type { AuctionLookup, HandshakeResult } from '../types';

export interface LiveServiceDeps {
	auctions: AuctionLookup;
	jwtSecret: string;
	/** Tests lower it; the contract value is 50. */
	maxRooms?: number;
	now?: () => Date;
}

export interface LiveService {
	/** Decides who a connecting socket is. `token` is whatever the client put in `auth.token`. */
	authenticate(token: unknown): HandshakeResult;
	join(input: { auctionId: number; alreadyJoined: boolean; roomCount: number }): Promise<JoinAck>;
	serverTime(): string;
}

export function createLiveService({ auctions, jwtSecret, maxRooms = MAX_ROOMS_PER_SOCKET, now = () => new Date() }: LiveServiceDeps): LiveService {
	return {
		authenticate(token) {
			// api.md section 7: the token is optional, so "no token" is an anonymous watcher...
			if (token === undefined || token === null || token === '') return { ok: true, userId: null };
			// ...but a token that is present must be valid. Anything that is not a string is not a token.
			if (typeof token !== 'string') return { ok: false };
			const userId = authenticateToken(token, jwtSecret);
			return userId === null ? { ok: false } : { ok: true, userId };
		},

		async join({ auctionId, alreadyJoined, roomCount }) {
			if (!(await auctions.exists(auctionId))) return { ok: false, error: 'not_found' };
			// A repeat join changes nothing, so it must not be refused (or counted) just because the socket is full.
			if (!alreadyJoined && roomCount >= maxRooms) return { ok: false, error: 'too_many_rooms' };
			return { ok: true, serverTime: now().toISOString() };
		},

		serverTime: () => now().toISOString(),
	};
}
