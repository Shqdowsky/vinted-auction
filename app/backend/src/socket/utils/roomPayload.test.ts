import { describe, expect, it } from 'vitest';
import { parseRoomPayload } from './roomPayload';

describe('parseRoomPayload', () => {
	it.each([
		[{ auctionId: 5 }, 5],
		[{ auctionId: '7' }, 7],
		[{ auctionId: 2_147_483_647 }, 2_147_483_647],
		[{ auctionId: 1, extra: 'ignored' }, 1],
	])('%j is the auction id %i', (payload, id) => {
		expect(parseRoomPayload(payload)).toEqual({ kind: 'ok', auctionId: id });
	});

	it.each([
		['null', null],
		['undefined', undefined],
		['a string', 'auction:1'],
		['a number', 5],
		['an array', [5]],
		['no auctionId', {}],
		['auctionId null', { auctionId: null }],
		['auctionId an object', { auctionId: { id: 5 } }],
		['auctionId a boolean', { auctionId: true }],
		['auctionId an array', { auctionId: [5] }],
	])('%s has the wrong shape: malformed', (_name, payload) => {
		expect(parseRoomPayload(payload)).toEqual({ kind: 'malformed' });
	});

	it.each([
		[0],
		[-3],
		[1.5],
		[2_147_483_648],
		[Number.MAX_SAFE_INTEGER + 2],
		['abc'],
		['5x'],
		['-1'],
		['1.5'],
		['1e3'],
		[' 5'],
		[''],
		['user:8'],
	])('a well-typed but impossible id (%j) is not_found', (auctionId) => {
		expect(parseRoomPayload({ auctionId })).toEqual({ kind: 'not_found' });
	});
});
