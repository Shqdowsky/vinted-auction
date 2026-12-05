import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { BACKEND_DIR, FRONTEND_DIR, TESTING_DIR } from './env';

const isWin = process.platform === 'win32';

/** Runs `npm run <script>` in the backend against the test environment and returns exit code + output. */
export function runBackendScript(script: string, args: string[], env: NodeJS.ProcessEnv) {
	const r = spawnSync(isWin ? 'npm.cmd' : 'npm', ['run', script, ...(args.length ? ['--', ...args] : [])], {
		cwd: BACKEND_DIR,
		env,
		encoding: 'utf8',
		shell: isWin,
		timeout: 120_000,
	});
	return { code: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

export function localBin(name: string): string {
	return path.join(TESTING_DIR, 'node_modules', '.bin', isWin ? `${name}.cmd` : name);
}

/** Starts the backend (tsx src/server.ts) in the test environment. Caller must stop it. */
export function startBackend(env: NodeJS.ProcessEnv): ChildProcess {
	return spawn(localBin('tsx'), ['src/server.ts'], { cwd: BACKEND_DIR, env, shell: isWin, stdio: 'pipe' });
}

/** Starts the frontend dev server (vite) on another port, pointed at the test API. Read-only use of ../frontend. */
export function startFrontend(port: number, apiUrl: string): ChildProcess {
	const vite = path.join(FRONTEND_DIR, 'node_modules', '.bin', isWin ? 'vite.cmd' : 'vite');
	return spawn(vite, ['--port', String(port), '--strictPort'], {
		cwd: FRONTEND_DIR,
		env: { ...process.env, VITE_API_URL: apiUrl },
		shell: isWin,
		stdio: 'pipe',
	});
}

export function stop(child: ChildProcess | undefined): void {
	if (!child || child.killed || child.pid === undefined) return;
	if (isWin) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
	else child.kill('SIGTERM');
}

export async function waitForHttp(url: string, timeoutMs = 60_000): Promise<void> {
	const start = Date.now();
	let last = '';
	while (Date.now() - start < timeoutMs) {
		try {
			const res = await fetch(url);
			if (res.status < 500) return;
			last = `status ${res.status}`;
		} catch (e) {
			last = (e as Error).message;
		}
		await new Promise((r) => setTimeout(r, 300));
	}
	throw new Error(`${url} did not come up within ${timeoutMs} ms (${last})`);
}
