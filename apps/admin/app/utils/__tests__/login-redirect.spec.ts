import { describe, expect, it, vi } from 'vitest';
import { redirectToLogin } from '../login-redirect';
import { leavePanel } from '../logout';

const pending = () => {
  let finish: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => (finish = resolve));
  return { promise, finish };
};

describe('going to the login page', () => {
  it('goes once for the answers that ask for it together (several requests of one page end with a 401 at once)', async () => {
    const wait = pending();
    const navigate = vi.fn(() => wait.promise);
    const first = redirectToLogin(navigate);
    const second = redirectToLogin(navigate);
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/login');
    wait.finish();
    await Promise.all([first, second]);
  });

  it('goes again for a later one, once the first navigation is over, even when it failed', async () => {
    const navigate = vi.fn().mockRejectedValueOnce(new Error('aborted')).mockResolvedValue(undefined);
    await expect(redirectToLogin(navigate)).rejects.toThrow('aborted');
    await redirectToLogin(navigate);
    expect(navigate).toHaveBeenCalledTimes(2);
  });

  // The 401 of the logout is answered by the interceptor of `$fetch`, which navigates by itself; `currentPath` still says where the user was until that navigation ends.
  it('does not navigate a second time for a logout whose 401 already started the navigation, whatever the path says yet', async () => {
    const wait = pending();
    const navigate = vi.fn(() => wait.promise);
    void redirectToLogin(navigate); // what the interceptor did
    const leaving = leavePanel({
      api: () => Promise.reject(Object.assign(new Error('unauthorized'), { statusCode: 401 })),
      forgetAgentData: () => undefined,
      refreshSession: () => Promise.resolve(),
      navigate: (path) => (path === '/login' ? redirectToLogin(navigate) : undefined),
      currentPath: () => '/inbox', // the navigation has not ended
    });
    await new Promise((resolve) => setTimeout(resolve)); // the logout goes on while the navigation is still pending
    wait.finish();
    expect(await leaving).toBe('left');
    expect(navigate).toHaveBeenCalledTimes(1);
  });
});

/** A fresh copy of the module for each test: what it records lasts as long as the page, and each test is a page. */
const freshModule = async () => {
  vi.resetModules();
  return import('../login-redirect');
};

describe('going to the login page with the reason the session ended (F85)', () => {
  it('replaces a plain navigation on its way when a later answer gives the suspension reason', async () => {
    const { redirectToLogin } = await freshModule();
    const wait = pending();
    const navigate = vi.fn<(path: string) => Promise<void>>(() => wait.promise);
    const plain = redirectToLogin(navigate);
    const suspended = redirectToLogin(navigate, 'TENANT_SUSPENDED');
    expect(navigate.mock.calls).toEqual([['/login'], ['/login?error=TENANT_SUSPENDED']]);
    wait.finish();
    await Promise.all([plain, suspended]);
  });

  it('keeps the suspension reason when a plain end of the session follows it, during the navigation and after it', async () => {
    const { redirectToLogin } = await freshModule();
    const wait = pending();
    const navigate = vi.fn<(path: string) => Promise<void>>(() => wait.promise);
    const suspended = redirectToLogin(navigate, 'TENANT_SUSPENDED');
    const plain = redirectToLogin(navigate);
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/login?error=TENANT_SUSPENDED');
    wait.finish();
    await Promise.all([suspended, plain]);
    await redirectToLogin(navigate);
    expect(navigate).toHaveBeenLastCalledWith('/login?error=TENANT_SUSPENDED');
  });

  it('records the first reason given and returns it for every plain end after it', async () => {
    const { sessionEndReason } = await freshModule();
    expect(sessionEndReason()).toBeUndefined();
    expect(sessionEndReason('TENANT_SUSPENDED')).toBe('TENANT_SUSPENDED');
    expect(sessionEndReason()).toBe('TENANT_SUSPENDED');
  });
});
