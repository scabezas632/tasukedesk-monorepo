import type { Connection } from 'mongoose';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MongoReadinessProbe } from '../mongo-readiness-probe.js';

function connectionWith(readyState: number, command: () => Promise<unknown>): Connection {
  return { readyState, db: { command } } as unknown as Connection;
}

describe('MongoReadinessProbe', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves when the server answers a ping', async () => {
    const command = vi.fn(() => Promise.resolve({ ok: 1 }));
    await expect(new MongoReadinessProbe(connectionWith(1, command), 2000).check()).resolves.toBeUndefined();
    expect(command).toHaveBeenCalledWith({ ping: 1 });
  });

  it.each([0, 2, 3])('rejects without pinging when the connection state is %s (not connected)', async (state) => {
    const command = vi.fn(() => Promise.resolve({ ok: 1 }));
    await expect(new MongoReadinessProbe(connectionWith(state, command), 2000).check()).rejects.toThrow('not connected');
    expect(command).not.toHaveBeenCalled();
  });

  it('rejects when the ping fails', async () => {
    const probe = new MongoReadinessProbe(connectionWith(1, () => Promise.reject(new Error('socket closed'))), 2000);
    await expect(probe.check()).rejects.toThrow();
  });

  it('rejects when the ping does not answer within the timeout', async () => {
    const probe = new MongoReadinessProbe(connectionWith(1, () => new Promise(() => undefined)), 2000);
    const outcome = expect(probe.check()).rejects.toThrow('did not answer');
    await vi.advanceTimersByTimeAsync(2000);
    await outcome;
  });

  it('does not leave its timer behind after a quick answer', async () => {
    await new MongoReadinessProbe(connectionWith(1, () => Promise.resolve({ ok: 1 })), 2000).check();
    expect(vi.getTimerCount()).toBe(0);
  });
});
