import { spawnSync } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';

/** The connection string with the database `name` in its path, whatever the string had (none, `/`, another database, options, several hosts). */
export function withDatabase(uri: string, name: string): string {
  const match = /^(mongodb(?:\+srv)?:\/\/[^/?]+)\/?([^?]*)(\?.*)?$/.exec(uri);
  if (match === null) throw new Error('Not a MongoDB connection string');
  return `${match[1] as string}/${name}${match[3] ?? ''}`;
}

/** Polls `url` until it answers OK. Fails at once when `alive` says the process behind it is gone, and at the deadline otherwise. */
export async function waitFor(name: string, url: string, options: { readonly alive?: () => boolean; readonly timeoutMs?: number } = {}): Promise<void> {
  const deadline = Date.now() + (options.timeoutMs ?? 60_000);
  for (;;) {
    if (options.alive?.() === false) throw new Error(`${name} exited before it became ready (set E2E_VERBOSE=1 to see its output)`);
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return; // a server that accepts the connection and never answers must not hang the wait
    } catch {
      // not listening yet
    }
    if (Date.now() > deadline) throw new Error(`${name} did not become ready at ${url}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/**
 * SIGTERM to the process group, then SIGKILL to it if anything in it is still alive after `graceMs`: pnpm starts node, and a stuck server
 * (or the child that outlives its parent) must not outlive the test.
 */
export async function stopProcess(child: ChildProcess, graceMs = 5000): Promise<void> {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === 'win32') return stopTreeOnWindows(pid, graceMs);
  const send = (name: NodeJS.Signals | 0): boolean => {
    try {
      process.kill(-pid, name);
      return true;
    } catch {
      return false; // the group is gone
    }
  };
  if (!send('SIGTERM')) return;
  const deadline = Date.now() + graceMs;
  while (send(0) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  if (send(0)) {
    send('SIGKILL');
    while (send(0) && Date.now() < deadline + 2000) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Windows has no process groups nor POSIX signals (`process.kill(-pid)` throws): `taskkill /T` ends the tree under `pid` instead, first asking it to close,
 * then forcing it once `graceMs` has passed.
 */
async function stopTreeOnWindows(pid: number, graceMs: number): Promise<void> {
  const alive = (): boolean => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  if (!alive()) return;
  spawnSync('taskkill', ['/pid', String(pid), '/T'], { stdio: 'ignore' });
  const deadline = Date.now() + graceMs;
  while (alive() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
  if (alive()) {
    spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
    while (alive() && Date.now() < deadline + 2000) await new Promise((resolve) => setTimeout(resolve, 50));
  }
}
