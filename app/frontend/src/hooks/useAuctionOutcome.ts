import type { AuctionDetail, AuctionStatus } from '@auction/shared';
import { selectLiveEnded } from '../features/live/liveSlice';
import { useAppSelector } from './redux';

type Result = Partial<Pick<AuctionDetail, 'winner' | 'finalPrice'>>;

/**
 * The fetched auction with a result it does not know yet: from a later fetch of the auction alone (`answer`), or from
 * `auction:ended`. A fetched result always wins.
 */
export function useAuctionOutcome<T extends { id: number; status: AuctionStatus } & Result>(auction: T, answer?: AuctionDetail): T & Result {
	const ended = useAppSelector((s) => selectLiveEnded(s, auction.id));
	if (auction.status !== 'active') return auction;
	const result = answer?.id === auction.id && answer.status !== 'active' ? answer : ended;
	if (!result) return auction;
	return { ...auction, status: result.status, winner: result.winner, finalPrice: result.finalPrice };
}
