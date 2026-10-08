import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { agent, urls } from './ports';

/**
 * A DEVELOPMENT server of the panel: the component catalog (`/_design`) is registered only in development, so the production build the stack runs has no such page. The server talks to the
 * API and the identity provider of the stack, and signs agents in like the panel does (the catalog is a page of the panel: it needs a session). It builds into its own folder so that it never
 * touches the `.nuxt/` that typecheck and the production build use.
 */
export interface DesignServer {
  readonly origin: string;
  stop(): Promise<void>;
}

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url));

export async function startDesignServer(port: number, origin: string): Promise<DesignServer> {
  const child: ChildProcess = spawn('corepack', ['pnpm', '--filter', 'admin', 'exec', 'nuxt', 'dev', '--port', String(port), '--host', 'localhost'], {
    cwd: repositoryRoot,
    detached: true, // its own process group: pnpm starts node, and both must go
    stdio: process.env.E2E_VERBOSE === undefined ? 'ignore' : 'inherit',
    env: {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      TASUKE_BUILD_DIR: `.nuxt/design-dev-${String(port)}`,
      NUXT_SESSION_PASSWORD: randomBytes(32).toString('hex'),
      NUXT_TASUKE_API_URL: urls.api,
      NUXT_PANEL_ORIGIN: origin,
      NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: agent.provider, label: 'Development', ssoUrl: `${urls.idp}/tasuke/sso` }]),
    },
  });
  const stop = (): Promise<void> =>
    new Promise((resolve) => {
      if (child.pid === undefined || child.exitCode !== null) return resolve();
      child.once('exit', () => resolve());
      try {
        process.kill(-child.pid, 'SIGTERM');
      } catch {
        resolve();
      }
      setTimeout(resolve, 5000).unref();
    });
  const deadline = Date.now() + 120_000;
  for (;;) {
    try {
      if ((await fetch(`${origin}/api/auth/providers`, { signal: AbortSignal.timeout(3000) })).ok) break;
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`the development panel did not become ready at ${origin}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return { origin, stop };
}
