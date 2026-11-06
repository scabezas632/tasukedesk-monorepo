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
  const deps = (api: ApiFn, options: { path?: string; refresh?: () => Promise<unknown> } = {}) => {
    const calls: string[] = [];
    return {
      calls,
      deps: {
        api: (url: string, options: { method: 'POST' }) => (calls.push('api'), api(url, options)),
        forgetAgentData: () => void calls.push('clear'),
        markSignedOut: () => void calls.push('signed out'),
        refreshSession: () => (calls.push('refresh'), options.refresh?.() ?? Promise.resolve()),
        navigate: (path: string) => (calls.push(`go ${path}`), Promise.resolve()),
        currentPath: () => options.path ?? '/inbox',
      },
    };
  };

  it('clears what the client remembers, refreshes its copy of the session, tells the login page the agent signed out and goes there, in that order, when the BFF ended the session', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockResolvedValue(undefined));
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'signed out', 'go /login']);
  });

  it('does the same when the session had already ended (a 401): the cached session is refreshed, not trusted', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockRejectedValue({ statusCode: 401 }));
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'signed out', 'go /login']);
  });

  it('neither navigates a second time nor marks the sign-out when the answer of the BFF already sent the user to the login page (the interceptor of a 401 does, and that page says the session ended)', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockRejectedValue({ statusCode: 401 }), { path: '/login' });
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh']);
  });

  it('still goes to the login page, and does not throw, when the client cannot re-read its session: the server ended it, which is what matters', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockResolvedValue(undefined), { refresh: () => Promise.reject(new Error('offline')) });
    expect(await leavePanel(d)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'signed out', 'go /login']);
  });

  it('still goes to the login page when the sign-out cannot be marked: the notice is a courtesy, the navigation is not', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockResolvedValue(undefined));
    const failing = { ...d, markSignedOut: () => { calls.push('signed out'); throw new Error('no Nuxt app'); } };
    expect(await leavePanel(failing)).toBe('left');
    expect(calls).toEqual(['api', 'clear', 'refresh', 'signed out', 'go /login']);
  });

  it('stays, touching nothing, when the network or the server failed: the user is still signed in', async () => {
    const { calls, deps: d } = deps(vi.fn<ApiFn>().mockRejectedValue(new Error('offline')));
    expect(await leavePanel(d)).toBe('stayed');
    expect(calls).toEqual(['api']);
  });
});
