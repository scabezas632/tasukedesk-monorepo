import { describe, expect, it, vi } from 'vitest';
import { CSRF_HEADER } from '../../../shared/utils/csrf-header';
import { installApiSession } from '../api-session';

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

describe('installApiSession (F49)', () => {
  it('wraps the global $fetch with the CSRF header and the end of the session on a 401', () => {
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
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    const ended = vi.fn();
    installApiSession(target, navigate, ended);
    target.$fetch.chain[0]?.onResponseError?.({ response: { status: 401, _data: { statusCode: 401, data: { code: 'TENANT_SUSPENDED' } } } });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/login?error=TENANT_SUSPENDED'));
    expect(ended).toHaveBeenCalledExactlyOnceWith('TENANT_SUSPENDED');
  });

  it('reads any other 401 as an ended session, whatever code it carries', async () => {
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    const ended = vi.fn();
    installApiSession(target, navigate, ended);
    target.$fetch.chain[0]?.onResponseError?.({ response: { status: 401, _data: { data: { code: 'SESSION_ENDED' } } } });
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledExactlyOnceWith('/login'));
    expect(ended).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('is idempotent: running the install again (hot reload, a second app) keeps the original and wraps it once, never a wrapper of a wrapper', () => {
    const target = { $fetch: fakeFetch() };
    const navigate = vi.fn();
    installApiSession(target, navigate);
    installApiSession(target, navigate);
    installApiSession(target, navigate);
    expect(target.$fetch.chain).toHaveLength(1);
  });
});
