import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { AuctionDetail, BidTooLowDetails, RateLimitedDetails } from '@auction/shared';
import { useAppSelector } from '../hooks/redux';
import { useRemaining } from '../hooks/useRemaining';
import { useSecondsLeft } from '../hooks/useSecondsLeft';
import { eurosToCents } from '../features/auctions/auctionFilters';
import { usePlaceBidMutation } from '../features/auctions/auctionsApi';
import { selectLiveValues } from '../features/live/liveSlice';
import { parseApiError, type ParsedError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatMoney } from '../lib/format';
import { TextField } from './TextField';

const INVALID_AMOUNT = 'Enter an amount in euros, for example 12.50';

/** `details` is untrusted JSON: only a number is used. */
function numberFrom<T>(details: unknown, key: keyof T & string): number | null {
	const value = (details as Record<string, unknown> | undefined)?.[key];
	return typeof value === 'number' ? value : null;
}

export function BidPanel({ auction }: { auction: AuctionDetail }) {
	const user = useAppSelector((s) => s.auth.user);
	const values = useAppSelector((s) => selectLiveValues(s, auction));
	const remaining = useRemaining(values.endsAt);
	const [placeBid] = usePlaceBidMutation();
	const [amount, setAmount] = useState('');
	const [fieldError, setFieldError] = useState<string | undefined>();
	const [error, setError] = useState<ParsedError | null>(null);
	const [placed, setPlaced] = useState(false);
	const [busy, setBusy] = useState(false);
	/** `details.minAmount` of the last `bid_too_low`. */
	const [serverMinimum, setServerMinimum] = useState(0);
	const [retryAt, setRetryAt] = useState<number | null>(null);
	// State updates are too late to stop a second submit in the same tick.
	const sending = useRef(false);
	const hintId = useId();

	const [endWait] = useState(() => () => {
		setRetryAt(null);
		setError(null);
	});
	const wait = useSecondsLeft(retryAt, endWait);

	// A hint only (api.md rule 4): the server decides.
	const computedMinimum = values.bidCount === 0 ? auction.startPrice : values.currentPrice + auction.minIncrement;
	const minimum = Math.max(computedMinimum, serverMinimum);

	let blocked: ReactNode = null;
	if (auction.status === 'unsold') blocked = 'This auction ended without bids.';
	else if (auction.status !== 'active') blocked = 'This auction has ended.';
	// Only the server ends an auction: at zero the panel waits for it.
	else if (remaining <= 0) blocked = 'Ending…';
	else if (!user) blocked = <Link to="/login">Log in to bid</Link>;
	else if (user.id === auction.seller.id) blocked = 'This is your auction, so you cannot bid on it.';
	else if (values.leaderId === user.id) blocked = 'You are already the highest bidder.';

	const disabled = blocked !== null || busy;

	async function onSubmit(e: FormEvent) {
		e.preventDefault();
		if (sending.current || disabled || retryAt !== null) return;
		setError(null);
		setPlaced(false);
		const cents = eurosToCents(amount);
		if (cents === null || cents === 0) {
			setFieldError(INVALID_AMOUNT);
			return;
		}
		setFieldError(undefined);
		sending.current = true;
		setBusy(true);
		const result = await placeBid({ auctionId: auction.id, amount: cents });
		sending.current = false;
		setBusy(false);
		if (!('error' in result)) {
			setAmount('');
			setPlaced(true);
			return;
		}
		const parsed = parseApiError(result.error);
		setError(parsed);
		if (parsed.code === 'bid_too_low') {
			setServerMinimum(numberFrom<BidTooLowDetails>(parsed.details, 'minAmount') ?? 0);
		} else if (parsed.code === 'rate_limited') {
			const seconds = numberFrom<RateLimitedDetails>(parsed.details, 'retryAfterSeconds');
			if (seconds !== null && seconds > 0) setRetryAt(Date.now() + seconds * 1000);
		} else if (parsed.code === 'validation_error') {
			const reason = (parsed.details as Record<string, unknown> | undefined)?.amount;
			if (typeof reason === 'string') setFieldError(reason);
		}
	}

	return (
		<section className="bid-panel" aria-label="Place a bid">
			<dl className="facts">
				<dt>Current price</dt>
				<dd>{formatMoney(values.currentPrice)}</dd>
				<dt>Minimum increment</dt>
				<dd>{formatMoney(auction.minIncrement)}</dd>
			</dl>
			<form className="form bid-panel__form" onSubmit={onSubmit} noValidate>
				<TextField
					label="Your bid (€)"
					type="text"
					inputMode="decimal"
					autoComplete="off"
					value={amount}
					error={fieldError}
					disabled={disabled}
					{...(fieldError ? {} : { 'aria-describedby': hintId })}
					onChange={(e) => {
						setAmount(e.target.value);
						setFieldError(undefined);
					}}
				/>
				<p id={hintId} className="bid-panel__hint">
					Minimum bid: {formatMoney(minimum)}
				</p>
				{error &&
					(retryAt !== null ? (
						<>
							{/* Announced once; the ticking copy is for the eyes only. */}
							<p role="alert" className="sr-only">
								{errorMessage(error)}
							</p>
							<p className="form__error" aria-hidden="true">
								{errorMessage({ code: error.code, details: { retryAfterSeconds: wait } })}
							</p>
						</>
					) : (
						<p role="alert" className="form__error">
							{errorMessage(error)}
						</p>
					))}
				<button type="submit" className="button button--primary" disabled={disabled || retryAt !== null} aria-busy={busy}>
					{busy ? 'Placing bid…' : 'Place bid'}
				</button>
			</form>
			<p role="status" className="bid-panel__status">
				{placed && values.leaderId === user?.id ? 'Bid placed.' : ''}
			</p>
			{blocked !== null && <p className="bid-panel__blocked">{blocked}</p>}
		</section>
	);
}
