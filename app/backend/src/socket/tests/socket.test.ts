// A real Socket.IO server on an ephemeral port and real socket.io-client sockets; only the auction lookup is fake.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { io as connect } from 'socket.io-client';
import type { Socket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signToken } from '../../auth/token';
import type { AuctionLookup } from '../types';
import { createLiveServer } from '..';
import type { LiveServer } from '..';

const SECRET = 'live-route-secret';
const ORIGIN = 'http://localhost:5173';
const NOW = new Date('2026-12-01T12:00:00.000Z');

class FakeLookup implements AuctionLookup {
	/** Auctions 1..60 exist. */
	async exists(id: number): Promise<boolean> {
		return Number.isInteger(id) && id >= 1 && id <= 60;
	}
}

interface Ctx {
	url: string;
	live: LiveServer;
	clients: Socket[];
	client(token?: unknown): Socket;
	connected(token?: unknown): Promise<Socket>;
}

let ctx: Ctx;

async function startServer(timeSyncIntervalMs = 60_000): Promise<Ctx> {
	const http = createServer((_req, res) => res.end('ok'));
	const live = createLiveServer(http, {
		corsOrigin: ORIGIN,
		jwtSecret: SECRET,
		auctions: new FakeLookup(),
		timeSyncIntervalMs,
		now: () => NOW,
	});
	await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
	const url = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
	const clients: Socket[] = [];
	const client = (token?: unknown) => {
		const s = connect(url, { auth: token === undefined ? {} : { token }, reconnection: false, forceNew: true, transports: ['websocket'] });
		clients.push(s);
		return s;
	};
	const connected = (token?: unknown) =>
		new Promise<Socket>((resolve, reject) => {
			const s = client(token);
			s.once('connect', () => resolve(s));
			s.once('connect_error', (e) => reject(e));
		});
	return { url, live, clients, client, connected };
}

beforeEach(async () => {
	ctx = await startServer();
});
afterEach(async () => {
	for (const c of ctx.clients) c.disconnect();
	await ctx.live.close();
});

const ack = <T>(s: Socket, event: string, payload: unknown): Promise<T> => s.timeout(2000).emitWithAck(event, payload) as Promise<T>;
const once = <T>(s: Socket, event: string): Promise<T> => new Promise((resolve) => s.once(event, resolve));
/** Resolves true when nothing arrives within `ms`. */
const silent = (s: Socket, event: string, ms = 150): Promise<boolean> =>
	new Promise((resolve) => {
		const t = setTimeout(() => resolve(true), ms);
		s.once(event, () => {
			clearTimeout(t);
			resolve(false);
		});
	});

describe('handshake', () => {
	it('lets an anonymous socket (no token) connect', async () => {
		const s = await ctx.connected();
		expect(s.connected).toBe(true);
	});

	it.each([[null], [undefined], ['']])('treats token %j as anonymous', async (token) => {
		expect((await ctx.connected(token)).connected).toBe(true);
	});

	it('lets a socket with a valid token connect', async () => {
		expect((await ctx.connected(signToken(7, SECRET))).connected).toBe(true);
	});

	it.each([
		['garbage', 'not-a-jwt'],
		['another secret', signToken(7, 'other-secret')],
		['expired', jwt.sign({}, SECRET, { subject: '7', expiresIn: -10, algorithm: 'HS256' })],
		['not a string', 12345],
	])('rejects a token that is %s with connect error "unauthorized"', async (_name, token) => {
		const err = await ctx.connected(token).catch((e: Error) => e);
		expect(err).toBeInstanceOf(Error);
		expect((err as Error).message).toBe('unauthorized');
	});

	it('puts an authenticated socket into room user:{id} and an anonymous one into none', async () => {
		const authed = await ctx.connected(signToken(7, SECRET));
		const anon = await ctx.connected();
		const inRoom = (await ctx.live.io.in('user:7').fetchSockets()).map((s) => s.id);
		expect(inRoom).toEqual([authed.id]);
		expect(inRoom).not.toContain(anon.id);
		expect([...(await ctx.live.io.fetchSockets()).find((s) => s.id === anon.id)!.rooms].filter((r) => r.startsWith('user:'))).toEqual([]);
	});

	it('uses the REST CORS origin (and no other) for the polling transport', async () => {
		const allowed = await fetch(`${ctx.url}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: ORIGIN } });
		expect(allowed.headers.get('access-control-allow-origin')).toBe(ORIGIN);
		const foreign = await fetch(`${ctx.url}/socket.io/?EIO=4&transport=polling`, { headers: { Origin: 'http://evil.example' } });
		expect(foreign.headers.get('access-control-allow-origin')).not.toBe('http://evil.example');
	});
});

describe('time:sync', () => {
	it('is sent to a socket right after it connects', async () => {
		const s = ctx.client();
		const payload = await once<{ serverTime: string }>(s, 'time:sync');
		expect(payload).toEqual({ serverTime: NOW.toISOString() });
	});

	it('is repeated by one server-wide timer, and stops when the server closes', async () => {
		await ctx.live.close();
		ctx = await startServer(40);
		const s = ctx.client();
		let count = 0;
		s.on('time:sync', () => count++);
		await vi.waitFor(() => expect(count).toBeGreaterThanOrEqual(3), { timeout: 2000 });
		const closing = ctx.live.close();
		await closing;
		const after = count;
		await new Promise((r) => setTimeout(r, 150));
		expect(count).toBe(after); // nothing arrives once the timer is cleared
	});
});

describe('auction:join / auction:leave', () => {
	it('join acks ok with the server time', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', { auctionId: 5 })).toEqual({ ok: true, serverTime: NOW.toISOString() });
		const rooms = (await ctx.live.io.fetchSockets()).find((x) => x.id === s.id)!.rooms;
		expect(rooms.has('auction:5')).toBe(true);
	});

	it('works for anonymous sockets too', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', { auctionId: 5 })).toMatchObject({ ok: true });
	});

	it.each([
		['an unknown auction', { auctionId: 9999 }],
		['zero', { auctionId: 0 }],
		['a negative id', { auctionId: -3 }],
		['a decimal', { auctionId: 1.5 }],
		['a non-numeric string', { auctionId: 'abc' }],
		['a numeric string with junk', { auctionId: '5x' }],
	])('%s is not_found and joins nothing', async (_name, payload) => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', payload)).toEqual({ ok: false, error: 'not_found' });
		const rooms = [...(await ctx.live.io.fetchSockets()).find((x) => x.id === s.id)!.rooms];
		expect(rooms.filter((r) => r.startsWith('auction:'))).toEqual([]);
	});

	it('accepts the id as a digit string too', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', { auctionId: '7' })).toMatchObject({ ok: true });
	});

	it.each([
		['null', null],
		['undefined', undefined],
		['a string', 'auction:1'],
		['a number', 5],
		['an array', [5]],
		['an empty object', {}],
		['auctionId null', { auctionId: null }],
		['auctionId an object', { auctionId: { id: 5 } }],
		['auctionId a boolean', { auctionId: true }],
		['auctionId an array', { auctionId: [5] }],
	])('a malformed payload (%s) gets { ok: false, error: validation_error } and the server survives', async (_name, payload) => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', payload)).toEqual({ ok: false, error: 'validation_error' });
		expect(await ack(s, 'auction:join', { auctionId: 1 })).toMatchObject({ ok: true }); // still serving
	});

	it('survives an emit without any ack callback', async () => {
		const s = await ctx.connected();
		s.emit('auction:join', { auctionId: 1 });
		s.emit('auction:join', null);
		s.emit('auction:leave');
		expect(await ack(s, 'auction:join', { auctionId: 2 })).toMatchObject({ ok: true });
	});

	it('joining the same room twice is idempotent and counts once', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:join', { auctionId: 1 })).toMatchObject({ ok: true });
		expect(await ack(s, 'auction:join', { auctionId: 1 })).toMatchObject({ ok: true });
		for (let id = 2; id <= 50; id++) expect(await ack(s, 'auction:join', { auctionId: id })).toMatchObject({ ok: true });
		// 50 distinct rooms now (not 51 counted), and a repeat join at the limit still works:
		expect(await ack(s, 'auction:join', { auctionId: 1 })).toMatchObject({ ok: true });
	});

	it('the 51st distinct auction room is too_many_rooms; leaving one makes space again', async () => {
		const s = await ctx.connected();
		for (let id = 1; id <= 50; id++) expect(await ack(s, 'auction:join', { auctionId: id })).toMatchObject({ ok: true });
		expect(await ack(s, 'auction:join', { auctionId: 51 })).toEqual({ ok: false, error: 'too_many_rooms' });
		expect(await ack(s, 'auction:leave', { auctionId: 1 })).toEqual({ ok: true });
		expect(await ack(s, 'auction:join', { auctionId: 51 })).toMatchObject({ ok: true });
	});

	it('holds the limit when 60 joins are sent at once without waiting for acks', async () => {
		const s = await ctx.connected();
		const acks = await Promise.all(Array.from({ length: 60 }, (_, i) => ack<{ ok: boolean }>(s, 'auction:join', { auctionId: i + 1 })));
		expect(acks.filter((a) => a.ok)).toHaveLength(50);
		const rooms = [...(await ctx.live.io.fetchSockets()).find((x) => x.id === s.id)!.rooms];
		expect(rooms.filter((r) => r.startsWith('auction:'))).toHaveLength(50);
	});

	it('the room limit does not count the private user room', async () => {
		const s = await ctx.connected(signToken(7, SECRET)); // already in user:7 and its own id room
		for (let id = 1; id <= 50; id++) expect(await ack(s, 'auction:join', { auctionId: id })).toMatchObject({ ok: true });
	});

	it('the limit is per socket', async () => {
		const a = await ctx.connected();
		const b = await ctx.connected();
		for (let id = 1; id <= 50; id++) await ack(a, 'auction:join', { auctionId: id });
		expect(await ack(b, 'auction:join', { auctionId: 1 })).toMatchObject({ ok: true });
	});

	it('leave acks ok, also when the socket never joined, and also for an unknown id', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:leave', { auctionId: 3 })).toEqual({ ok: true });
		expect(await ack(s, 'auction:leave', { auctionId: 9999 })).toEqual({ ok: true });
	});

	it('leave removes the socket from the room', async () => {
		const s = await ctx.connected();
		await ack(s, 'auction:join', { auctionId: 3 });
		await ack(s, 'auction:leave', { auctionId: 3 });
		const rooms = (await ctx.live.io.fetchSockets()).find((x) => x.id === s.id)!.rooms;
		expect(rooms.has('auction:3')).toBe(false);
	});

	it('a malformed leave payload gets { ok: false, error: validation_error }', async () => {
		const s = await ctx.connected();
		expect(await ack(s, 'auction:leave', null)).toEqual({ ok: false, error: 'validation_error' });
		expect(await ack(s, 'auction:leave', { auctionId: {} })).toEqual({ ok: false, error: 'validation_error' });
	});
});

describe('emitting through LiveEvents', () => {
	const bidder = { id: 2, name: 'Bo', avatar: null };

	it('bid:new reaches the sockets in room auction:{id} and nobody else', async () => {
		const watcher = await ctx.connected();
		const other = await ctx.connected();
		const stranger = await ctx.connected();
		await ack(watcher, 'auction:join', { auctionId: 5 });
		await ack(other, 'auction:join', { auctionId: 6 });
		const payload = { auctionId: 5, amount: 700, bidder, bidCount: 1, endsAt: NOW.toISOString() };
		const got = once(watcher, 'bid:new');
		const otherQuiet = silent(other, 'bid:new');
		const strangerQuiet = silent(stranger, 'bid:new');
		ctx.live.events.bidNew(5, payload);
		expect(await got).toEqual(payload);
		expect(await otherQuiet).toBe(true);
		expect(await strangerQuiet).toBe(true);
	});

	it('bid:outbid reaches only the sockets of that user, not other users or anonymous sockets', async () => {
		const target = await ctx.connected(signToken(8, SECRET));
		const targetSecondTab = await ctx.connected(signToken(8, SECRET));
		const otherUser = await ctx.connected(signToken(9, SECRET));
		const anon = await ctx.connected();
		const payload = { auctionId: 5, title: 'Jacket', amount: 700, bidder };
		const got = Promise.all([once(target, 'bid:outbid'), once(targetSecondTab, 'bid:outbid')]);
		const quiet = Promise.all([silent(otherUser, 'bid:outbid'), silent(anon, 'bid:outbid')]);
		ctx.live.events.bidOutbid(8, payload);
		expect(await got).toEqual([payload, payload]);
		expect(await quiet).toEqual([true, true]);
	});

	it('a client cannot join someone else\'s private room through auction:join', async () => {
		const attacker = await ctx.connected();
		await ack(attacker, 'auction:join', { auctionId: 'user:8' });
		const victimPayload = { auctionId: 5, title: 'Jacket', amount: 700, bidder };
		const quiet = silent(attacker, 'bid:outbid');
		ctx.live.events.bidOutbid(8, victimPayload);
		expect(await quiet).toBe(true);
	});
});

describe('shutdown', () => {
	it('close() disconnects clients and resolves', async () => {
		const s = await ctx.connected();
		const gone = once(s, 'disconnect');
		await ctx.live.close();
		await gone;
		expect(s.connected).toBe(false);
	});
});
