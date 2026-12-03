import { selectWasOutbid } from '../features/live/liveSlice';
import { useAppSelector } from './redux';

/** The logged-in user's standing; null for anonymous visitors and people who have not been in front. */
export function useStanding(auctionId: number, leaderId: number | null): 'winning' | 'outbid' | null {
	const userId = useAppSelector((s) => s.auth.user?.id);
	const outbid = useAppSelector((s) => selectWasOutbid(s, auctionId));
	if (userId === undefined) return null;
	if (leaderId === userId) return 'winning';
	return outbid ? 'outbid' : null;
}
