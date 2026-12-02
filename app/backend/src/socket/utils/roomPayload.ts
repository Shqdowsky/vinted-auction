const INT32_MAX = 2_147_483_647;

export type RoomPayload = { kind: 'ok'; auctionId: number } | { kind: 'malformed' } | { kind: 'not_found' };

/**
 * `{ auctionId }` from a client. Two different failures on purpose (task B4.4):
 * - wrong SHAPE (no object, field missing, null, object, boolean...) is `malformed` -> validation_error;
 * - a well-typed value that cannot name an auction (0, -3, 1.5, "abc") is `not_found`.
 * A digit string is accepted as the id, like the REST path segment.
 */
export function parseRoomPayload(payload: unknown): RoomPayload {
	if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return { kind: 'malformed' };
	const raw = (payload as { auctionId?: unknown }).auctionId;
	let id: number;
	if (typeof raw === 'number') id = raw;
	else if (typeof raw === 'string') id = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
	else return { kind: 'malformed' };
	return Number.isSafeInteger(id) && id >= 1 && id <= INT32_MAX ? { kind: 'ok', auctionId: id } : { kind: 'not_found' };
}
