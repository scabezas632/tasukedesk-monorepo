// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLinearConnect } from '../useLinearConnect';

/** Starting the Linear connection (ADR-0124 §1): ask the API, remember the screen for the way back, leave for Linear's consent. */
let api: ReturnType<typeof vi.fn>;
let navigated: Array<{ to: string; external?: boolean }>;

const AUTHORIZATION = { authorizationUrl: 'https://linear.app/oauth/authorize?state=s', expiresAt: '2026-11-30T12:10:00.000Z' };
const RETURN_KEY = 'tasuke.linear-connect.return';

beforeEach(() => {
  navigated = [];
  window.sessionStorage.clear();
  api = vi.fn(() => Promise.resolve(AUTHORIZATION));
  Object.assign(globalThis, {
    useApi: () => api,
    useRoute: () => ({ fullPath: '/product/linear?product=p1' }),
    navigateTo: (to: string, options?: { external?: boolean }) => {
      navigated.push({ to, ...(options?.external === undefined ? {} : { external: options.external }) });
      return Promise.resolve();
    },
  });
});
afterEach(() => {
  window.sessionStorage.clear();
});

describe('useLinearConnect', () => {
  it('asks the API where the consent is, remembers this screen and leaves for Linear', async () => {
    expect(await useLinearConnect()()).toBeUndefined();

    expect(api).toHaveBeenCalledWith('/api/integrations/linear/connection-attempts', { method: 'POST' });
    expect(window.sessionStorage.getItem(RETURN_KEY)).toBe('/product/linear?product=p1');
    expect(navigated).toEqual([{ to: AUTHORIZATION.authorizationUrl, external: true }]);
  });

  it('answers the code of a refusal and remembers nothing, going nowhere', async () => {
    api = vi.fn(() => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'LINEAR_NOT_CONFIGURED' } } })));

    expect(await useLinearConnect()()).toBe('LINEAR_NOT_CONFIGURED');
    expect(window.sessionStorage.getItem(RETURN_KEY)).toBeNull();
    expect(navigated).toEqual([]);
  });

  // Review t9c: a browser that blocks storage throws on reading `window.sessionStorage` itself; the connection still goes to Linear.
  it('still leaves for Linear when the browser blocks storage', async () => {
    const storage = Object.getOwnPropertyDescriptor(window, 'sessionStorage');
    Object.defineProperty(window, 'sessionStorage', {
      configurable: true,
      get: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    try {
      expect(await useLinearConnect()()).toBeUndefined();
      expect(navigated).toEqual([{ to: AUTHORIZATION.authorizationUrl, external: true }]);
    } finally {
      if (storage === undefined) Reflect.deleteProperty(window, 'sessionStorage');
      else Object.defineProperty(window, 'sessionStorage', storage);
    }
  });
});
