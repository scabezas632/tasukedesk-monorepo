import { createServer } from 'node:net';
import type { ChildProcess } from 'node:child_process';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** The system calls `stopGroup` makes, injectable so a test can drive a group that never goes away on a clock of its own. */
export interface ProcessSystem {
  kill(pid: number, signal: NodeJS.Signals | 0): void;
  now(): number;
  sleep(ms: number): Promise<void>;
}

const realSystem: ProcessSystem = { kill: (pid, signal) => process.kill(pid, signal), now: () => Date.now(), sleep };

export interface StopGroupOptions {
  /** Named in the error when the group cannot be stopped, with its port. */
  readonly name: string;
  readonly port: number;
  /** How long the group has to exit after SIGTERM before it is killed. */
  readonly graceMs?: number;
  /** How long the group has to disappear after SIGKILL before the teardown gives up and says so. */
  readonly killWaitMs?: number;
  readonly system?: ProcessSystem;
}

/** Whether any process of the group led by `pid` is still alive (signal 0 only checks; an unreaped zombie still counts). */
function groupAlive(system: ProcessSystem, pid: number): boolean {
  try {
    system.kill(-pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits until the group is gone or `ms` have passed; whether it is gone. */
async function waitForGroupExit(system: ProcessSystem, pid: number, ms: number): Promise<boolean> {
  const deadline = system.now() + ms;
  while (groupAlive(system, pid)) {
    if (system.now() >= deadline) return false;
    await system.sleep(100);
  }
  return true;
}

/**
 * Stops a server started with `detached: true` and resolves only once its whole process group is gone: `pnpm start` exits before the node process it runs, and the API keeps its
 * port for seconds while it shuts down. A group still alive after `graceMs` is killed. A teardown that returned earlier left the API listening, and the next run's readiness check
 * reached that dying API instead of its own (the next run's first specs then failed with API_UNREACHABLE / ECONNREFUSED). A group that still answers after SIGKILL (a zombie that
 * nobody reaps, such as a grandchild reparented to a PID 1 that does not reap in a container) is given `killWaitMs` and then reported by name and port: the teardown never hangs.
 */
export async function stopGroup(child: ChildProcess, { name, port, graceMs = 10_000, killWaitMs = 3_000, system = realSystem }: StopGroupOptions): Promise<void> {
  const { pid } = child;
  if (pid === undefined || !groupAlive(system, pid)) return;
  try {
    system.kill(-pid, 'SIGTERM');
  } catch {
    return;
  }
  if (await waitForGroupExit(system, pid, graceMs)) return;
  try {
    system.kill(-pid, 'SIGKILL');
  } catch {
    return;
  }
  if (await waitForGroupExit(system, pid, killWaitMs)) return;
  throw new Error(`${name} (process group ${String(pid)}, port ${String(port)}) is still there ${String(killWaitMs)} ms after SIGKILL: stop it by hand before the next run`);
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
