// Structural types so tests can pass plain fakes instead of real pg/ioredis clients.
interface Queryable {
	query(sql: string): Promise<unknown>;
}
interface Pingable {
	ping(): Promise<string>;
}

export interface HealthStatus {
	postgres: boolean;
	redis: boolean;
}
export type HealthCheck = () => Promise<HealthStatus>;

/** Pings both dependencies independently so one failure does not hide the state of the other. */
export function createHealthCheck(pg: Queryable, redis: Pingable): HealthCheck {
	return async () => {
		const [postgres, redisUp] = await Promise.all([
			pg.query('SELECT 1').then(
				() => true,
				() => false,
			),
			redis.ping().then(
				(reply) => reply === 'PONG',
				() => false,
			),
		]);
		return { postgres, redis: redisUp };
	};
}
