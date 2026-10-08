import { describe, expect, it, vi } from 'vitest';
import { leavePanel, signOut } from '../logout';

describe('signing out', () => {
  it('is done when the BFF ends the session', async () => {
    const api = vi.fn().mockResolvedValue(undefined);
    expect(await signOut(api)).toBe('done');
    expect(api).toHaveBeenCalledWith('/api/auth/logout', { method: 'POST' });
  });

  it('is already over when the session had ended: the 401 sends the user to the login page by itself', async () => {
    expect(await signOut(vi.fn().mockRejectedValue({ statusCode: 401 }))).toBe('ended');
    expect(await signOut(vi.fn().mockRejectedValue({ response: { status: 401 } }))).toBe('ended');
  });

  it('failed when the network or the server did, and the user is still signed in', async () => {
    expect(await signOut(vi.fn().mockRejectedValue(new Error('offline')))).toBe('failed');
    expect(await signOut(vi.fn().mockRejectedValue({ statusCode: 503 }))).toBe('failed');
  });
});

// F48: whatever way the session ended, the copy the client keeps of it is refreshed before the login page, or the auth middleware sends the user straight back.
describe('leaving the panel', () => {
  type ApiFn = (url: string, options: { method: 'POST' }) => Promise<unknown>;
  const deps = (api: ApiFn) => {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        api: (url: string, options: { method: 'POST' }) => (calls.push('api'), api(url, options)),
        clearTicketCache: () => void calls.push('clear'),
        refreshSession: () => (calls.push('refresh'), Promise.resolve()),
        navigate: (path: string) => (calls.push(`go ${path}`), Promise.resolve()),
      },
    };
  };

  it('clears what the client remembers, refreshes its copy of the session and goes to the login page, in that order, when the BFF ended the session', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockResolvedValue(undefined));
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'go /login']);
  });

  it('does the same when the session had already ended (a 401): the cached session is refreshed, not trusted', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockRejectedValue({ statusCode: 401 }));
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'go /login']);
  });

  it('stays, touching nothing, when the network or the server failed: the user is still signed in', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockRejectedValue(new Error('offline')));
    expect(await leavePanel(d)).toBe('stayed');
    expect(calls).toEqual(['api']);
  });
});
