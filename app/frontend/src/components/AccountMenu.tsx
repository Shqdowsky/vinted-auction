import { useCallback, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { UserSelf } from '@auction/shared';
import { useAppDispatch } from '../hooks/redux';
import { loggedOut } from '../features/auth/authSlice';
import { useDismiss } from '../hooks/useDismiss';

export function AccountMenu({ user }: { user: UserSelf }) {
	const [open, setOpen] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	const dispatch = useAppDispatch();
	const navigate = useNavigate();
	const close = useCallback(() => setOpen(false), []);
	useDismiss(ref, open, close);

	return (
		<div className="account" ref={ref}>
			<button type="button" className="flat-button flat-button--icon" aria-label="Account menu" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
				{user.avatar ? <img src={user.avatar} alt="" className="avatar" /> : <span className="avatar avatar--initial">{user.name.charAt(0).toUpperCase()}</span>}
			</button>
			{open && (
				<div className="menu" role="menu" aria-label="Account">
					<Link role="menuitem" to={`/users/${user.id}`} onClick={close}>Profile</Link>
					<Link role="menuitem" to="/me/bids" onClick={close}>My bids</Link>
					<Link role="menuitem" to="/me/auctions" onClick={close}>My auctions</Link>
					<button
						type="button"
						role="menuitem"
						onClick={() => {
							close();
							dispatch(loggedOut());
							navigate('/');
						}}
					>
						Log out
					</button>
				</div>
			)}
		</div>
	);
}
