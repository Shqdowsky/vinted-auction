export type Ack<T> = (reply: T) => void;

/** A client may omit the ack callback (or send something else); that must never throw inside the server. */
export function safeAck<T>(ack: unknown): Ack<T> {
	return typeof ack === 'function' ? (ack as Ack<T>) : () => undefined;
}
