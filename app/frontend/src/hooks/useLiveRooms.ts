import { useEffect } from 'react';
import { useAppDispatch } from './redux';
import { liveJoin, liveLeave } from '../features/live/liveActions';

/** Watches these auction rooms while the component is mounted. A new array with the same ids changes nothing. */
export function useLiveRooms(auctionIds: number[]) {
	const dispatch = useAppDispatch();
	const key = auctionIds.join(',');

	useEffect(() => {
		const ids = key ? key.split(',').map(Number) : [];
		for (const id of ids) dispatch(liveJoin(id));
		return () => {
			for (const id of ids) dispatch(liveLeave(id));
		};
	}, [key, dispatch]);
}
