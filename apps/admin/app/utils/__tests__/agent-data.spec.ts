import { describe, expect, it, vi } from 'vitest';
import { installApiSession } from '../api-session';
import { trackAgent } from '../agent-data';
import { leavePanel } from '../logout';
import { createTicketCache } from '../ticket-cache';

// F62: what the client holds for one agent is gone before another agent can see it. A cache of agent A's tickets stands for every per-agent cache of the client.
const cacheWithTicketOfA = async () => {
  const fetchOne = vi.fn((id: string) => Promise.resolve({ id, ownedBy: fetchOne.mock.calls.length === 1 ? 'A' : 'B' }));
  const cache = createTicketCache(fetchOne, 60_000);
  await cache.get('tk1');
  expect(cache.peek('tk1')).toEqual({ id: 'tk1', ownedBy: 'A' });
  return { cache, fetchOne };
};

describe('forgetting the data of an agent when the agent changes', () => {
  it('forgets everything when another agent shows up, so that B never reads the ticket A had open', async () => {
    const { cache, fetchOne } = await cacheWithTicketOfA();
    const tracker = trackAgent(() => cache.clear());
    tracker.seen('agent-a');
    tracker.seen('agent-b');
    expect(cache.peek('tk1')).toBeUndefined();
    expect(await cache.get('tk1')).toEqual({ id: 'tk1', ownedBy: 'B' });
    expect(fetchOne).toHaveBeenCalledTimes(2);
  });

  it('forgets when the agent goes away (the session ended), and keeps everything while it is the same agent', () => {
    const clear = vi.fn();
    const tracker = trackAgent(clear);
    tracker.seen(undefined); // loading
    tracker.seen('agent-a');
    tracker.seen('agent-a');
    expect(clear).not.toHaveBeenCalled();
    tracker.seen(undefined);
    expect(clear).toHaveBeenCalledOnce();
  });
});

// What clearing the client's data does to the NEW agent's own data: the identity of B is itself keyed data, so a clear when B shows up wipes B's own, and B has to be read again.
describe('reading the new agent again after the data of the old one was forgotten', () => {
  it('reads again once, and only, when another agent shows up in place of the first', () => {
    const clear = vi.fn();
    const reload = vi.fn();
    const tracker = trackAgent(clear, reload);
    tracker.seen('agent-a');
    expect(reload).not.toHaveBeenCalled(); // the first agent of the window: nothing was cleared
    tracker.seen('agent-b');
    expect(clear).toHaveBeenCalledOnce();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does not take the echo of its own clear (the identity read as empty) for the session ending, which would clear what was just read again', async () => {
    const clear = vi.fn();
    const reload = vi.fn();
    const tracker = trackAgent(clear, reload);
    tracker.seen('agent-a');
    tracker.seen('agent-b'); // clears; B's own identity goes with it
    tracker.seen(undefined); // the echo
    expect(clear).toHaveBeenCalledOnce();
    tracker.seen('agent-b'); // read again
    expect(clear).toHaveBeenCalledOnce();
    await Promise.resolve(); // the read is over
    await Promise.resolve();
    tracker.seen(undefined); // now the session really ends
    expect(clear).toHaveBeenCalledTimes(2);
  });

  // F85: the echo is tied to the clear it follows, so a clear that never passes the identity through "empty" cannot leave a flag that swallows the real end of a session later.
  it('takes the echo only while the new agent is being read again: once that is done, an empty identity is the end of a session', async () => {
    const clear = vi.fn();
    let finish: () => void = () => undefined;
    const reload = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const tracker = trackAgent(clear, reload);
    tracker.seen('agent-a');
    tracker.seen('agent-b');
    expect(clear).toHaveBeenCalledOnce();
    finish(); // the new agent was read again, and the identity never went through "empty"
    await Promise.resolve();
    await Promise.resolve();
    tracker.seen(undefined); // the session really ends
    expect(clear).toHaveBeenCalledTimes(2);
  });

  it('takes the echo that arrives while the new agent is being read again', () => {
    const clear = vi.fn();
    let finish: () => void = () => undefined;
    const tracker = trackAgent(clear, () => new Promise<void>((resolve) => (finish = resolve)));
    tracker.seen('agent-a');
    tracker.seen('agent-b');
    tracker.seen(undefined); // the echo, during the read
    expect(clear).toHaveBeenCalledOnce();
    finish();
  });

  it('does not take an echo for a read that failed either: the flag is gone once the read ended, however it ended', async () => {
    const clear = vi.fn();
    const tracker = trackAgent(clear, () => Promise.reject(new Error('offline')));
    tracker.seen('agent-a');
    tracker.seen('agent-b');
    await new Promise((resolve) => setTimeout(resolve));
    tracker.seen(undefined);
    expect(clear).toHaveBeenCalledTimes(2);
  });

  it('does not read anything again when the session ended: there is nobody to read', () => {
    const reload = vi.fn();
    const tracker = trackAgent(vi.fn(), reload);
    tracker.seen('agent-a');
    tracker.seen(undefined);
    expect(reload).not.toHaveBeenCalled();
  });
});

// F87: a read that never settles cannot keep the echo window open forever, or a real end of session would be swallowed for good.
describe('an echo window that cannot be kept open by a read that never ends', () => {
  it('takes the echo once, and the next empty identity is the end of a session even while the read is still hanging', () => {
    const clear = vi.fn();
    const tracker = trackAgent(clear, () => new Promise<void>(() => undefined));
    tracker.seen('agent-a');
    tracker.seen('agent-b');
    tracker.seen(undefined); // the echo
    expect(clear).toHaveBeenCalledOnce();
    tracker.seen('agent-b'); // the identity is read again, the first read still hanging
    tracker.seen(undefined); // an empty identity now is not an echo: the window closed when it was taken
    expect(clear).toHaveBeenCalledTimes(2);
  });

  it('closes the window when another agent is seen, whatever the read does', () => {
    const clear = vi.fn();
    const tracker = trackAgent(clear, () => new Promise<void>(() => undefined));
    tracker.seen('agent-a');
    tracker.seen('agent-b'); // window open, no echo came
    tracker.seen('agent-b');
    tracker.seen(undefined); // the session ends
    expect(clear).toHaveBeenCalledTimes(2);
  });

  it('closes the window after a time limit when the read never settles and nothing else is seen', () => {
    vi.useFakeTimers();
    try {
      const clear = vi.fn();
      const tracker = trackAgent(clear, () => new Promise<void>(() => undefined), 5_000);
      tracker.seen('agent-a');
      tracker.seen('agent-b');
      vi.advanceTimersByTime(4_999);
      tracker.seen(undefined); // still inside the window: an echo
      expect(clear).toHaveBeenCalledOnce();
      tracker.seen('agent-b');
      tracker.seen('agent-c'); // another switch, another window
      vi.advanceTimersByTime(5_001);
      tracker.seen(undefined);
      expect(clear).toHaveBeenCalledTimes(3); // the second switch's clear and the real end
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('forgetting the data of an agent when the session ends', () => {
  it('on a logout and then a sign-in as another agent, the cached ticket of the first one is gone', async () => {
    const { cache } = await cacheWithTicketOfA();
    const api = vi.fn().mockResolvedValue(undefined);
    await leavePanel({ api, forgetAgentData: () => cache.clear(), refreshSession: () => Promise.resolve(), navigate: () => undefined, currentPath: () => '/inbox' });
    expect(cache.peek('tk1')).toBeUndefined();
  });

  it('on a 401 (the session ended elsewhere), before the user is sent to the login page', async () => {
    const { cache } = await cacheWithTicketOfA();
    const order: string[] = [];
    let defaults: { onResponseError?: (context: { response: { status: number } }) => void } = {};
    const target = { $fetch: { create: (d: typeof defaults) => ((defaults = d), target.$fetch) } };
    installApiSession(target, (path) => order.push(`go ${path}`), () => { cache.clear(); order.push('forget'); });
    defaults.onResponseError?.({ response: { status: 401 } });
    expect(order).toEqual(['forget', 'go /login']);
    expect(cache.peek('tk1')).toBeUndefined();
  });

  it('does not forget on any other answer', () => {
    const forget = vi.fn();
    let defaults: { onResponseError?: (context: { response: { status: number } }) => void } = {};
    const target = { $fetch: { create: (d: typeof defaults) => ((defaults = d), target.$fetch) } };
    installApiSession(target, vi.fn(), forget);
    defaults.onResponseError?.({ response: { status: 403 } });
    expect(forget).not.toHaveBeenCalled();
  });
});
