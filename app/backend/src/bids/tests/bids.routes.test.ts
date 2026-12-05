import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../app';
import { signToken } from '../../auth/token';
import { UserNotFoundError } from '../../errors';
import { ENDS_AT_MS, fakeBidStack, successOutcome } from './fakes';
import { createBidsRouter } from '../routes/bids.routes';

const SECRET = 'route-test-secret';

function setup() {
	const stack = fakeBidStack();
	const app = createApp({
		corsOrigin: 'http://localhost:5173',
		uploadsDir: '.',
		health: async () => ({ postgres: true, redis: true }),
		routes: [['/auctions', createBidsRouter({ ...stack, jwtSecret: SECRET })]],
	});
	const post = (body: unknown, { id = '9', userId = 5, token }: { id?: string; userId?: number; token?: string | null } = {}) => {
		const req = request(app).post(`/auctions/${id}/bids`);
		const t = token === undefined ? signToken(userId, SECRET) : token;
		if (t !== null) req.set('Authorization', `Bearer ${t}`);
		return req.send(body as object);
	};
	return { ...stack, app, post };
}

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => undefined);
	vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe('POST /auctions/:id/bids: auth', () => {
	it.each([
		['no Authorization header', null],
		['garbage token', 'not-a-jwt'],
		['token signed with another secret', signToken(5, 'other-secret')],
	])('%s gives 401 unauthorized and does nothing else', async (_name, token) => {
		const { post, limiter, scripts } = setup();
		const res = await post({ amount: 700 }, { token });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(limiter.hits).toHaveLength(0);
		expect(scripts.placeCalls).toHaveLength(0);
	});

	it('checks auth before the body: no token and a bad body is still 401', async () => {
		const { post } = setup();
		const res = await post({ amount: 'x' }, { token: null, id: 'abc' });
		expect(res.status).toBe(401);
	});

	it('a valid token for a deleted user is 401 unauthorized, not 500', async () => {
		const { post, store, scripts } = setup();
		store.failures = [new UserNotFoundError()];
		const res = await post({ amount: 700 });
		expect(res.status).toBe(401);
		expect(res.body.error).toBe('unauthorized');
		expect(scripts.revertCalls).toHaveLength(1); // Redis is put back
	});
});

describe('POST /auctions/:id/bids: body validation (400 before the rate limiter)', () => {
	it.each([
		['missing amount', {}],
		['amount as a string', { amount: '700' }],
		['amount with decimals', { amount: 700.5 }],
		['zero', { amount: 0 }],
		['negative', { amount: -100 }],
		['above int32', { amount: 2_147_483_648 }],
		['null', { amount: null }],
		['boolean', { amount: true }],
		['array', { amount: [700] }],
		['object', { amount: { v: 700 } }],
	])('%s gives 400 validation_error with details.amount', async (_name, body) => {
		const { post, limiter, scripts } = setup();
		const res = await post(body);
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
		expect(res.body.details).toHaveProperty('amount');
		expect(limiter.hits).toHaveLength(0); // a malformed body does not use up a hit
		expect(scripts.placeCalls).toHaveLength(0);
	});

	it('accepts exactly int32 max', async () => {
		const { post, scripts } = setup();
		scripts.outcome = successOutcome({ amount: 2_147_483_647 });
		expect((await post({ amount: 2_147_483_647 })).status).toBe(201);
	});

	it('an array or a string as the whole body is 400', async () => {
		const { post } = setup();
		expect((await post([700])).status).toBe(400);
		expect((await post('700')).status).toBe(400);
	});

	it('malformed JSON is 400 validation_error', async () => {
		const { app } = setup();
		const res = await request(app)
			.post('/auctions/9/bids')
			.set('Authorization', `Bearer ${signToken(5, SECRET)}`)
			.set('Content-Type', 'application/json')
			.send('{"amount": ');
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
	});

	it('a request without any body is 400, not a crash', async () => {
		const { app } = setup();
		const res = await request(app).post('/auctions/9/bids').set('Authorization', `Bearer ${signToken(5, SECRET)}`);
		expect(res.status).toBe(400);
		expect(res.body.error).toBe('validation_error');
	});

	it('validates the body before the id: bad body and bad id is 400', async () => {
		const { post } = setup();
		expect((await post({ amount: 'x' }, { id: 'abc' })).status).toBe(400);
	});
});

describe('POST /auctions/:id/bids: the id', () => {
	it.each(['abc', '1.5', '-1', '0', '1e3', '99999999999', '%00', '9%20'])('%s is 404 not_found before the rate limiter', async (id) => {
		const { post, limiter, scripts } = setup();
		const res = await post({ amount: 700 }, { id });
		expect(res.status).toBe(404);
		expect(res.body.error).toBe('not_found');
		expect(limiter.hits).toHaveLength(0);
		expect(scripts.placeCalls).toHaveLength(0);
	});

	it('passes the numeric id to Lua', async () => {
		const { post, scripts } = setup();
		await post({ amount: 700 }, { id: '123' });
		expect(scripts.placeCalls[0]).toMatchObject({ auctionId: 123 });
	});
});

describe('POST /auctions/:id/bids: rate limit', () => {
	it('429 rate_limited with details.retryAfterSeconds, and Lua is not run', async () => {
		const { post, limiter, scripts } = setup();
		limiter.decision = { allowed: false, retryAfterSeconds: 12 };
		const res = await post({ amount: 700 });
		expect(res.status).toBe(429);
		expect(res.body).toMatchObject({ error: 'rate_limited', details: { retryAfterSeconds: 12 } });
		expect(scripts.placeCalls).toHaveLength(0);
	});
});

describe('POST /auctions/:id/bids: success', () => {
	it('201 with bid, auction and extended; the bidder is the token user, never a body field', async () => {
		const { post, scripts, store } = setup();
		scripts.outcome = successOutcome({ userId: 5, amount: 700, previousLeaderId: 8 });
		const res = await post({ amount: 700, userId: 99, user: { id: 99 } }, { userId: 5 });
		expect(res.status).toBe(201);
		expect(res.body).toEqual({
			bid: { id: 1, auctionId: 9, amount: 700, createdAt: '2026-12-01T09:00:00.000Z', user: { id: 5, name: 'Bea', avatar: null } },
			auction: { currentPrice: 700, bidCount: 4, endsAt: new Date(ENDS_AT_MS).toISOString(), leaderId: 5 },
			extended: false,
		});
		expect(scripts.placeCalls).toEqual([{ auctionId: 9, userId: 5, amount: 700 }]);
		expect(store.records[0]!.userId).toBe(5);
	});

	it('reports extended: true with the later endsAt', async () => {
		const { post, scripts } = setup();
		scripts.outcome = successOutcome({ extended: true });
		const res = await post({ amount: 700 });
		expect(res.body.extended).toBe(true);
		expect(res.body.auction.endsAt).toBe(new Date(ENDS_AT_MS + 120_000).toISOString());
	});

	it('emits bid:new and bid:outbid after the insert', async () => {
		const { post, scripts, log } = setup();
		scripts.outcome = successOutcome({ previousLeaderId: 8 });
		await post({ amount: 700 });
		expect(log).toEqual(['limiter', 'placeBid', 'record', 'emit:bid:new', 'emit:bid:outbid', 'push:outbid']);
	});
});

describe('POST /auctions/:id/bids: refusals', () => {
	it('bid_too_low is 400 with details.minAmount', async () => {
		const { post, scripts } = setup();
		scripts.outcome = { ok: false, reason: 'bid_too_low', minAmount: 800 };
		const res = await post({ amount: 700 });
		expect(res.status).toBe(400);
		expect(res.body).toMatchObject({ error: 'bid_too_low', details: { minAmount: 800 } });
	});

	it.each([
		['own_auction', 403],
		['auction_ended', 409],
		['already_leading', 409],
	] as const)('%s is %i', async (reason, status) => {
		const { post, scripts, store, events } = setup();
		scripts.outcome = { ok: false, reason };
		const res = await post({ amount: 700 });
		expect(res.status).toBe(status);
		expect(res.body.error).toBe(reason);
		expect(store.records).toHaveLength(0);
		expect(events.newBids).toHaveLength(0);
	});

	it('no hash and no such auction is 404; no hash but a stored auction is 409 auction_ended', async () => {
		const { post, scripts, store } = setup();
		scripts.outcome = { ok: false, reason: 'missing' };
		store.exists = false;
		expect((await post({ amount: 700 })).status).toBe(404);
		store.exists = true;
		const res = await post({ amount: 700 });
		expect(res.status).toBe(409);
		expect(res.body.error).toBe('auction_ended');
	});
});

describe('POST /auctions/:id/bids: Postgres failure after Lua (CEO decision 2)', () => {
	it('answers 500 internal_error without internals, reverts Redis and emits no event', async () => {
		const { post, store, scripts, events } = setup();
		store.failures = [new Error('db password=secret leaked?'), new Error('db password=secret leaked?')];
		const res = await post({ amount: 700 });
		expect(res.status).toBe(500);
		expect(res.body).toEqual({ error: 'internal_error', message: 'Something went wrong' });
		expect(JSON.stringify(res.body)).not.toContain('secret');
		expect(scripts.revertCalls).toHaveLength(1);
		expect(events.newBids).toHaveLength(0);
		expect(events.outbids).toHaveLength(0);
	});

	it('a failing emit does not fail the request', async () => {
		const { post, events } = setup();
		events.failWith = new Error('socket down');
		expect((await post({ amount: 700 })).status).toBe(201);
	});
});
