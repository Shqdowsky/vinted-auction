import type { AuctionStatus } from '@auction/shared';
import { selectWasOutbid } from '../features/live/liveSlice';
import { useAppSelector } from './redux';

export interface StandingOf {
	status: AuctionStatus;
	leaderId: number | null;
	winnerId: number | null;
}

/** The logged-in user's standing; null for anonymous visitors and people who have nothing to be told. */
export function useStanding(auctionId: number, { status, leaderId, winnerId }: StandingOf): 'won' | 'winning' | 'outbid' | null {
	const userId = useAppSelector((s) => s.auth.user?.id);
	const outbid = useAppSelector((s) => selectWasOutbid(s, auctionId));
	if (userId === undefined) return null;
	if (status !== 'active') return winnerId === userId ? 'won' : null;
	if (leaderId === userId) return 'winning';
	return outbid ? 'outbid' : null;
}
