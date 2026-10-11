import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { stopGroup } from '../processes';

/** A process group as `kill` sees it, on a clock the test drives: `exitsOn` is the signal that ends it, `undefined` for one that never goes (a zombie nobody reaps). */
function fakeGroup(exitsOn: 'SIGTERM' | 'SIGKILL' | undefined) {
  let now = 0;
  let alive = true;
  const signals: string[] = [];
  return {
    signals,
    child: { pid: 4242 } as ChildProcess,
    system: {
      kill: (pid: number, signal: NodeJS.Signals | 0): void => {
        expect(pid).toBe(-4242); // always the whole group
        if (!alive) throw Object.assign(new Error('kill ESRCH'), { code: 'ESRCH' });
        if (signal === 0) return;
        signals.push(signal);
        if (signal === exitsOn) alive = false;
      },
      now: () => now,
      // Advances the clock and yields to the event loop, so a loop that never ends shows up as the test's own timeout, not as a frozen worker.
      sleep: (ms: number) => {
        now += ms;
        return new Promise<void>((resolve) => setImmediate(resolve));
      },
    },
  };
}

describe('stopGroup: stopping a server of the browser test stack', () => {
  it('resolves once the group is gone after SIGTERM, without killing it', async () => {
    const group = fakeGroup('SIGTERM');
    await stopGroup(group.child, { name: 'api', port: 3720, system: group.system });
    expect(group.signals).toEqual(['SIGTERM']);
  });

  it('kills a group that outlives the grace period, and resolves once it is gone', async () => {
    const group = fakeGroup('SIGKILL');
    await stopGroup(group.child, { name: 'api', port: 3720, system: group.system });
    expect(group.signals).toEqual(['SIGTERM', 'SIGKILL']);
  });

  it('gives up on a group that never disappears after SIGKILL (an unreaped zombie), naming the process and its port instead of hanging', { timeout: 2000 }, async () => {
    const group = fakeGroup(undefined);
    await expect(stopGroup(group.child, { name: 'api', port: 3720, system: group.system })).rejects.toThrow(/api .*port 3720.*SIGKILL/);
    expect(group.signals).toEqual(['SIGTERM', 'SIGKILL']);
  });
});
