import { describe, expect, it } from 'vitest';
import { signToken } from '../../auth/token';
import type { AuctionLookup } from '../types';
import { createLiveService } from './live.service';

const SECRET = 'live-secret';
const NOW = new Date('2026-12-01T12:00:00.000Z');

class FakeLookup implements AuctionLookup {
	known = new Set([1, 2, 3]);
	calls: number[] = [];
	async exists(id: number): Promise<boolean> {
		this.calls.push(id);
		return this.known.has(id);
	}
}

function setup(maxRooms = 2) {
	const lookup = new FakeLookup();
	const service = createLiveService({ auctions: lookup, jwtSecret: SECRET, maxRooms, now: () => NOW });
	return { lookup, service };
}

describe('authenticate (socket handshake)', () => {
	it.each([[undefined], [null], ['']])('no token (%j) is an anonymous socket', (token) => {
		expect(setup().service.authenticate(token)).toEqual({ ok: true, userId: null });
	});

	it('a valid token gives the user id', () => {
		expect(setup().service.authenticate(signToken(42, SECRET))).toEqual({ ok: true, userId: 42 });
	});

	it.each([
		['garbage', 'not-a-jwt'],
		['signed with another secret', signToken(42, 'other')],
		['a number', 12345],
		['an object', { token: 'x' }],
		['a boolean', true],
		['an array', ['a']],
	])('%s is rejected', (_name, token) => {
		expect(setup().service.authenticate(token)).toEqual({ ok: false });
	});
});

describe('join', () => {
	it('acks ok with the server time (ISO) for an existing auction', async () => {
		const { service } = setup();
		expect(await service.join({ auctionId: 1, alreadyJoined: false, roomCount: 0 })).toEqual({ ok: true, serverTime: NOW.toISOString() });
	});

	it('an unknown auction is not_found', async () => {
		const { service } = setup();
		expect(await service.join({ auctionId: 999, alreadyJoined: false, roomCount: 0 })).toEqual({ ok: false, error: 'not_found' });
	});

	it('at the room limit a new room is too_many_rooms', async () => {
		const { service } = setup(2);
		expect(await service.join({ auctionId: 3, alreadyJoined: false, roomCount: 2 })).toEqual({ ok: false, error: 'too_many_rooms' });
		expect(await service.join({ auctionId: 3, alreadyJoined: false, roomCount: 1 })).toMatchObject({ ok: true });
	});

	it('joining a room the socket is already in is allowed even at the limit (idempotent, not counted twice)', async () => {
		const { service } = setup(2);
		expect(await service.join({ auctionId: 1, alreadyJoined: true, roomCount: 2 })).toMatchObject({ ok: true });
	});

	it('an unknown auction is reported as not_found even when the socket is at the limit', async () => {
		const { service } = setup(2);
		expect(await service.join({ auctionId: 999, alreadyJoined: false, roomCount: 2 })).toEqual({ ok: false, error: 'not_found' });
	});
});

describe('serverTime', () => {
	it('is the injected clock as ISO', () => {
		expect(setup().service.serverTime()).toBe('2026-12-01T12:00:00.000Z');
	});
});
