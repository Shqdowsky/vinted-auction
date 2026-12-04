import { useCallback, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { PAGE_SIZE, type Notification, type NotificationType } from '@auction/shared';
import { useGetNotificationsQuery, useMarkAllNotificationsReadMutation, useMarkNotificationReadMutation } from '../features/notifications/notificationsApi';
import { useDismiss } from '../hooks/useDismiss';
import { parseApiError } from '../lib/apiError';
import { errorMessage } from '../lib/errorMessages';
import { formatDate } from '../lib/format';
import { imageUrl } from '../lib/imageUrl';

const MESSAGES: Record<NotificationType, string> = {
	outbid: 'You were outbid',
	won: 'You won this auction',
	sold: 'Your item was sold',
	unsold: 'Your auction ended without bids',
};

const MAX_BADGE = 99;

function NotificationItem({ notification, onOpen }: { notification: Notification; onOpen: (n: Notification) => void }) {
	const { auction, type, read, createdAt } = notification;
	return (
		<li>
			<Link to={`/auctions/${notification.auctionId}`} className={read ? 'notification' : 'notification notification--unread'} onClick={() => onOpen(notification)}>
				{auction.image ? <img className="notification__image" src={imageUrl(auction.image)} alt="" /> : <span className="notification__image" aria-hidden="true" />}
				<span className="notification__text">
					{!read && <span className="sr-only">Unread.</span>}
					<span className="notification__title">{auction.title}</span>
					<span className="notification__message">{MESSAGES[type]}</span>
					<time className="notification__time" dateTime={createdAt}>
						{formatDate(createdAt)}
					</time>
				</span>
			</Link>
		</li>
	);
}

/** Mounted per user (the header keys it by user id), so nothing of one user survives in its state. */
export function NotificationBell({ userId }: { userId: number }) {
	const { data, error, isError, isLoading, refetch } = useGetNotificationsQuery(userId, { refetchOnMountOrArgChange: true });
	const [markRead] = useMarkNotificationReadMutation();
	const [markAll, markAllResult] = useMarkAllNotificationsReadMutation();
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const panelId = useId();

	const close = useCallback(() => {
		// Closing with the focus inside the panel (Escape) must not drop it on the body.
		if (ref.current?.contains(document.activeElement)) button.current?.focus();
		setOpen(false);
	}, []);
	useDismiss(ref, open, close);

	const unread = data?.unreadCount ?? 0;

	function onOpen(notification: Notification) {
		if (!notification.read) void markRead(notification.id);
		setOpen(false);
	}

	let body;
	if (data && data.items.length > 0) {
		body = (
			<ul className="notifications__list">
				{data.items.slice(0, PAGE_SIZE).map((n) => (
					<NotificationItem key={n.id} notification={n} onOpen={onOpen} />
				))}
			</ul>
		);
	} else if (data) {
		body = <p className="notifications__note">No notifications yet</p>;
	} else if (isError && !isLoading) {
		body = (
			<div role="alert" className="notifications__note">
				<p>{errorMessage(parseApiError(error))}</p>
				<button type="button" className="button" onClick={() => void refetch()}>
					Retry
				</button>
			</div>
		);
	} else {
		body = (
			<p role="status" className="notifications__note">
				Loading notifications…
			</p>
		);
	}

	return (
		<div className="bell" ref={ref}>
			<button
				ref={button}
				type="button"
				className="flat-button flat-button--icon bell__button"
				aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
				aria-expanded={open}
				aria-controls={open ? panelId : undefined}
				onClick={() => {
					markAllResult.reset();
					setOpen((o) => !o);
				}}
			>
				<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
					<path d="M12 3a6 6 0 0 0-6 6v4l-2 3h16l-2-3V9a6 6 0 0 0-6-6Zm-2 15a2 2 0 0 0 4 0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
				</svg>
				{unread > 0 && (
					<span className="bell__count" data-testid="bell-count" aria-hidden="true">
						{unread > MAX_BADGE ? `${MAX_BADGE}+` : unread}
					</span>
				)}
			</button>
			{open && (
				<section id={panelId} className="notifications" aria-label="Notifications">
					<div className="notifications__head">
						<h2>Notifications</h2>
						<button type="button" className="notifications__read-all" disabled={unread === 0 || markAllResult.isLoading} onClick={() => void markAll()}>
							Mark all read
						</button>
					</div>
					{markAllResult.isError && (
						<p role="alert" className="form__error notifications__note">
							{errorMessage(parseApiError(markAllResult.error))}
						</p>
					)}
					{data && isError && (
						<div role="alert" className="notifications__stale">
							<span>Couldn't refresh</span>
							<button type="button" className="button" onClick={() => void refetch()}>
								Retry
							</button>
						</div>
					)}
					{body}
				</section>
			)}
		</div>
	);
}
