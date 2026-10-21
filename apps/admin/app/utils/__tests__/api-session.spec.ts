import { describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER } from '../../../shared/utils/csrf-header';

interface Defaults {
  headers?: Record<string, string>;
  onResponseError?: (context: { response: { status: number; _data?: unknown } }) => void;
}

/** A `$fetch` that remembers how it was derived: `create` returns a new function carrying the defaults of every wrapper before it. */
interface FakeFetch {
  create: (defaults: Defaults) => FakeFetch;
  readonly chain: readonly Defaults[];
}
const fakeFetch = (chain: readonly Defaults[] = []): FakeFetch => ({ chain, create: (defaults) => fakeFetch([...chain, defaults]) });

/** A fresh copy of the modules for each test: the reason a session ended lasts as long as the page (`login-redirect.ts`), and each test is a page. */
const freshInstall = async () => {
  vi.resetModules();
  return (await import('../api-session')).installApiSession;
};

const suspended = { response: { status: 401, _data: { statusCode: 401, data: { code: 'TENANT_SUSPENDED' } } } };
const plainEnd = { response: { status: 401, _data: { statusCode: 401, data: { code: 'SESSION_ENDED' } } } };

describe('installApiSession (F49)', () => {
  it('sends the agent to the login page naming the page the session ended on, so the sign-in comes back to it (T19)', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    installApiSession(target, navigate, () => undefined, () => '/inbox/t-1?product=p-1#escalations');
    target.$fetch.chain[0]?.onResponseError?.(plainEnd);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledOnce());
    const url = new URL(String(navigate.mock.calls[0]?.[0]), 'http://panel.test');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1#escalations');
  });

  it('keeps the reason next to the page (T19, F84)', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    installApiSession(target, navigate, () => undefined, () => '/inbox');
    target.$fetch.chain[0]?.onResponseError?.(suspended);
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/login?error=TENANT_SUSPENDED&returnTo=%2Finbox'));
  });

  it('wraps the global $fetch with the CSRF header and the end of the session on a 401', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    installApiSession(target, navigate);
    const [defaults] = target.$fetch.chain;
    expect(defaults?.headers).toEqual({ [CSRF_HEADER]: '1' });
    defaults?.onResponseError?.({ response: { status: 500 } });
    expect(navigate).not.toHaveBeenCalled();
    defaults?.onResponseError?.({ response: { status: 401 } });
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/login');
  });

  it('sends the agent of a suspended organization to the login page with the reason, which the BFF gives as the 401 of the ended session (F84)', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    const ended = vi.fn();
    installApiSession(target, navigate, ended);
    target.$fetch.chain[0]?.onResponseError?.({ response: { status: 401, _data: { statusCode: 401, data: { code: 'TENANT_SUSPENDED' } } } });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/login?error=TENANT_SUSPENDED'));
    expect(ended).toHaveBeenCalledExactlyOnceWith('TENANT_SUSPENDED');
  });

  it('reads any other 401 as an ended session, whatever code it carries', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    const ended = vi.fn();
    installApiSession(target, navigate, ended);
    target.$fetch.chain[0]?.onResponseError?.({ response: { status: 401, _data: { data: { code: 'SESSION_ENDED' } } } });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/login'));
    expect(ended).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('is idempotent: running the install again (hot reload, a second app) keeps the original and wraps it once, never a wrapper of a wrapper', async () => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    installApiSession(target, navigate);
    installApiSession(target, navigate);
    installApiSession(target, navigate);
    expect(target.$fetch.chain).toHaveLength(1);
  });

  // F85: the first answer that says the organization is suspended makes the BFF clear the session; the requests still in flight then get the plain 401 of an ended session.
  it.each([
    ['the suspension first, then plain ends', [suspended, plainEnd, plainEnd], ['/login?error=TENANT_SUSPENDED']],
    ['plain ends first, then the suspension', [plainEnd, plainEnd, suspended], ['/login', '/login?error=TENANT_SUSPENDED']],
  ])('lets the suspension reason win among 401s that end together (%s)', async (_, answers, paths) => {
    const installApiSession = await freshInstall();
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn<(path: string) => Promise<void>>(() => new Promise<void>(() => undefined)); // still on its way when the other answers arrive
    let sessionEnded: boolean | undefined;
    const ended = vi.fn((reason: string | undefined) => (sessionEnded = reason === undefined)); // what the plugin keeps for the login page
    installApiSession(target, navigate, ended);
    for (const answer of answers) target.$fetch.chain[0]?.onResponseError?.(answer);
    expect(navigate.mock.calls.map(([path]) => path)).toEqual(paths);
    expect(ended).toHaveBeenLastCalledWith('TENANT_SUSPENDED');
    expect(sessionEnded).toBe(false);
  });
});
