import { useEffect, useState } from 'react';
import type { AuctionDetail } from '@auction/shared';
import { selectLiveEnded } from '../features/live/liveSlice';
import { api } from '../lib/api';
import { useAppDispatch, useAppSelector } from './redux';

/**
 * Once the open auction is heard to have ended: fetches it again and drops the cached lists. Done by the auction page
 * and not by the socket, because refetching a list that is on screen would take the ended card away from under the user.
 * The bid history is also fetched again when a fetch (not the event) reveals the end: the last bid may have been missed.
 */
export function useEndedRefresh({ id, status }: Pick<AuctionDetail, 'id' | 'status'>) {
	const dispatch = useAppDispatch();
	const heard = useAppSelector((s) => selectLiveEnded(s, id) !== null);
	const stale = heard && status === 'active';
	const [openedActive] = useState(status === 'active');
	const endedWhileOpen = openedActive && (heard || status !== 'active');

	useEffect(() => {
		if (stale) dispatch(api.util.invalidateTags([{ type: 'Auction', id }, { type: 'AuctionList', id: 'LIST' }]));
	}, [stale, id, dispatch]);

	useEffect(() => {
		if (endedWhileOpen) dispatch(api.util.invalidateTags([{ type: 'Bids', id }]));
	}, [endedWhileOpen, id, dispatch]);
}
