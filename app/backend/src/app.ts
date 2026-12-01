import cors from 'cors';
import express from 'express';
import type { ErrorRequestHandler, RequestHandler, Router } from 'express';
import type { ErrorBody } from '@auction/shared';
import { HttpError, UserNotFoundError } from './errors';
import { createHealthRouter } from './health/routes/health.routes';
import type { HealthCheck } from './health/services/health.service';

export interface AppDeps {
	corsOrigin: string;
	uploadsDir: string;
	health: HealthCheck;
	/** Feature routers mounted as [path, router]; keeps app.ts free of feature knowledge. */
	routes?: Array<[string, Router]>;
}

const notFound: RequestHandler = (req, _res, next) => {
	next(new HttpError(404, 'not_found', `Route ${req.method} ${req.path} not found`));
};

const errorHandler: ErrorRequestHandler = (err, _req, res, next) => {
	if (res.headersSent) {
		next(err);
		return;
	}
	if (err instanceof HttpError) {
		const body: ErrorBody = { error: err.code, message: err.message };
		if (err.details !== undefined) body.details = err.details;
		res.status(err.status).json(body);
		return;
	}
	// Valid signature, but the user was deleted: api.md section 0 says 401, same as GET /auth/me.
	if (err instanceof UserNotFoundError) {
		const body: ErrorBody = { error: 'unauthorized', message: 'User no longer exists' };
		res.status(401).json(body);
		return;
	}
	// body-parser marks malformed JSON with a 4xx status; that is the client's fault, not ours.
	if (typeof err === 'object' && err !== null && (err as { type?: string }).type === 'entity.parse.failed') {
		const body: ErrorBody = { error: 'validation_error', message: 'Malformed JSON body' };
		res.status(400).json(body);
		return;
	}
	// Log the real cause server-side only; never leak internals to the client.
	console.error(err);
	const body: ErrorBody = { error: 'internal_error', message: 'Something went wrong' };
	res.status(500).json(body);
};

export function createApp(deps: AppDeps): express.Express {
	const app = express();
	// Callback form so a foreign Origin gets no CORS headers at all (a fixed string is echoed back to everyone).
	// `Date` is not a CORS-safelisted response header; exposing it lets the browser read the server clock.
	app.use(cors({ origin: (origin, cb) => cb(null, origin === deps.corsOrigin), exposedHeaders: ['Date'] }));
	app.use(express.json());
	app.use('/uploads', express.static(deps.uploadsDir));
	app.use(createHealthRouter(deps.health));
	for (const [path, router] of deps.routes ?? []) app.use(path, router);
	app.use(notFound);
	app.use(errorHandler);
	return app;
}
