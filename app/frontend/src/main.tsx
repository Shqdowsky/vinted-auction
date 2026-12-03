import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { store } from './app/store';
import { liveStart } from './features/live/liveActions';
import './styles/main.scss';

// Opened here and not in the store, so tests that build a store never touch the network.
store.dispatch(liveStart());

createRoot(document.getElementById('root')!).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
