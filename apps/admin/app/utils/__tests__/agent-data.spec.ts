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

describe('forgetting the data of an agent when the session ends', () => {
  it('on a logout and then a sign-in as another agent, the cached ticket of the first one is gone', async () => {
    const { cache } = await cacheWithTicketOfA();
    const api = vi.fn().mockResolvedValue(undefined);
    await leavePanel({ api, forgetAgentData: () => cache.clear(), refreshSession: () => Promise.resolve(), navigate: () => undefined });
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
