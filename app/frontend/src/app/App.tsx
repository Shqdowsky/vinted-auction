import { Provider } from 'react-redux';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { routes } from './routes';
import { providerFuture, routerFuture } from './routerFuture';
import { store } from './store';

const router = createBrowserRouter(routes, { future: routerFuture });

export function App() {
	return (
		<Provider store={store}>
			<RouterProvider router={router} future={providerFuture} />
		</Provider>
	);
}
