import { createServer } from 'node:net';
import type { ChildProcess } from 'node:child_process';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Whether any process of the group led by `pid` is still alive (signal 0 only checks). */
function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Stops a server started with `detached: true` and resolves only once its whole process group is gone: `pnpm start` exits before the node process it runs, and the API keeps its
 * port for seconds while it shuts down. A group still alive after `graceMs` is killed. A teardown that returned earlier left the API listening, and the next run's readiness check
 * reached that dying API instead of its own (the next run's first specs then failed with API_UNREACHABLE / ECONNREFUSED).
 */
export async function stopGroup(child: ChildProcess, graceMs = 10_000): Promise<void> {
  const { pid } = child;
  if (pid === undefined || !groupAlive(pid)) return;
  try {
    process.kill(-pid, 'SIGTERM');
  } catch {
    return;
  }
  const deadline = Date.now() + graceMs;
  while (groupAlive(pid) && Date.now() < deadline) await sleep(100);
  if (!groupAlive(pid)) return;
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    return;
  }
  while (groupAlive(pid)) await sleep(50);
}

const portFree = (port: number): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.listen({ port, exclusive: true }, () => probe.close(() => resolve(true)));
  });

/**
 * Waits until nothing listens on `ports`, and fails naming them when something still does after `timeoutMs`: a stack must never start next to a server it did not start, or its
 * readiness checks would be answered by that other server.
 */
export async function waitForFreePorts(ports: readonly number[], timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const busy: number[] = [];
    for (const port of ports) if (!(await portFree(port))) busy.push(port);
    if (busy.length === 0) return;
    if (Date.now() > deadline) throw new Error(`port ${busy.join(', ')} is in use: another stack (or a run that did not finish stopping) is listening there`);
    await sleep(250);
  }
}
