import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ANTI_SNIPING_SECONDS } from '@auction/shared';
import type { Redis } from 'ioredis';
import { auctionKey } from '../keys';
import type { BidScripts, LiveSnapshot, PlaceBidOutcome } from '../../bids/types';

const readScript = (name: string): string => readFileSync(fileURLToPath(new URL(`./scripts/${name}`, import.meta.url)), 'utf8');

type ScriptReply = Array<number | string>;
/** The commands ioredis adds with defineCommand. */
interface BidCommands {
	placeBid(key: string, userId: number, amount: number, antiSnipingMs: number): Promise<ScriptReply>;
	revertBid(key: string, ...args: Array<number | string>): Promise<number>;
}

const REFUSALS = ['missing', 'auction_ended', 'own_auction', 'already_leading'] as const;

/** Turns the flat array of placeBid.lua into a typed outcome. Exported for the unit test of the mapping. */
export function parsePlaceBidReply(reply: ScriptReply): PlaceBidOutcome {
	if (reply[0] === 1) {
		const [, price, leader, count, endsAt, prevPrice, prevLeader, prevCount, prevEndsAt, extended] = reply as number[];
		return {
			ok: true,
			current: { currentPrice: price!, leaderId: leader!, bidCount: count!, endsAt: endsAt! },
			// An empty string (no previous leader) is not a number: that is the "nobody led" marker.
			previous: {
				currentPrice: prevPrice!,
				leaderId: typeof prevLeader === 'number' ? prevLeader : null,
				bidCount: prevCount!,
				endsAt: prevEndsAt!,
			},
			extended: extended === 1,
		};
	}
	const reason = reply[1];
	if (reason === 'bid_too_low') return { ok: false, reason, minAmount: reply[2] as number };
	if ((REFUSALS as readonly unknown[]).includes(reason)) return { ok: false, reason: reason as (typeof REFUSALS)[number] };
	// A reply we do not know means the script and this file are out of step: fail loudly, never guess.
	throw new Error(`unexpected placeBid reply: ${JSON.stringify(reply)}`);
}

/**
 * Registers both scripts on `redis`. ioredis hashes each script once and sends EVALSHA; if the server answers
 * NOSCRIPT (the script cache was flushed or Redis restarted) it resends the full body with EVAL by itself.
 */
export function createRedisBidScripts(redis: Redis): BidScripts {
	redis.defineCommand('placeBid', { numberOfKeys: 1, lua: readScript('placeBid.lua') });
	redis.defineCommand('revertBid', { numberOfKeys: 1, lua: readScript('revertBid.lua') });
	const cmd = redis as unknown as BidCommands;

	return {
		async placeBid(auctionId, userId, amount) {
			return parsePlaceBidReply(await cmd.placeBid(auctionKey(auctionId), userId, amount, ANTI_SNIPING_SECONDS * 1000));
		},

		async revertBid(auctionId, ours: LiveSnapshot, previous: LiveSnapshot) {
			const restored = await cmd.revertBid(
				auctionKey(auctionId),
				ours.currentPrice,
				ours.leaderId ?? '',
				ours.bidCount,
				previous.currentPrice,
				previous.leaderId ?? '',
				previous.bidCount,
				previous.endsAt,
			);
			return restored === 1;
		},
	};
}
