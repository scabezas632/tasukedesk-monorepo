import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGACY_COOKIES, retireLegacyCookies } from '../legacy-cookies';
import type { LegacyCookieSteps } from '../legacy-cookies';

/**
 * F83c: an https panel names its cookies with the `__Host-` prefix (S9). A browser that signed in before that still sends the old ones; the BFF expires them, and ends the
 * API session the old session cookie held when it can still read it (the same session password), so the old session does not idle on in the API.
 */
describe('retiring the cookies of before the __Host- names (F83c)', () => {
  let expired: Array<[string, string]>;
  let revoked: string[];
  let warn: ReturnType<typeof vi.spyOn>;

  const steps = (overrides: Partial<LegacyCookieSteps> = {}): LegacyCookieSteps => ({
    hostPrefixed: true,
    cookies: {},
    refreshTokenOf: (sealed) => Promise.resolve(sealed === 'sealed-session' ? 'tsr_old' : undefined),
    revoke: (refreshToken) => (revoked.push(refreshToken), Promise.resolve()),
    expire: (name, path) => void expired.push([name, path]),
    ...overrides,
  });

  beforeEach(() => {
    expired = [];
    revoked = [];
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('names the three cookies of before, each on the path it was set on', () => {
    expect(LEGACY_COOKIES).toEqual([
      { name: 'nuxt-session', path: '/' },
      { name: 'tasuke-login', path: '/api/auth' },
      { name: 'tasuke-oidc', path: '/auth/oidc' },
    ]);
  });

  it('expires every old cookie the browser sent, and ends the API session of the old session cookie', async () => {
    await retireLegacyCookies(steps({ cookies: { 'nuxt-session': 'sealed-session', 'tasuke-login': 'a', 'tasuke-oidc': 'b', '__Host-nuxt-session': 'new' } }));
    expect(expired).toEqual([
      ['nuxt-session', '/'],
      ['tasuke-login', '/api/auth'],
      ['tasuke-oidc', '/auth/oidc'],
    ]);
    expect(revoked).toEqual(['tsr_old']);
  });

  it('expires an old session cookie it cannot read without asking the API anything', async () => {
    await retireLegacyCookies(steps({ cookies: { 'nuxt-session': 'sealed-with-another-password' } }));
    expect(expired).toEqual([['nuxt-session', '/']]);
    expect(revoked).toEqual([]);
  });

  it('still expires the old session cookie when reading it or revoking fails, and says so by a constant key', async () => {
    await retireLegacyCookies(steps({ cookies: { 'nuxt-session': 'sealed-session' }, refreshTokenOf: () => Promise.reject(new Error('Session expired! tsr_secret')) }));
    expect(expired).toEqual([['nuxt-session', '/']]);
    expect(warn.mock.calls).toEqual([['legacy_session_revocation_skipped']]);
  });

  it('touches nothing when the browser sent no old cookie', async () => {
    await retireLegacyCookies(steps({ cookies: { '__Host-nuxt-session': 'new' } }));
    expect([expired, revoked]).toEqual([[], []]);
  });

  it('touches nothing while the panel still uses those names (local http)', async () => {
    await retireLegacyCookies(steps({ hostPrefixed: false, cookies: { 'nuxt-session': 'sealed-session', 'tasuke-login': 'a' } }));
    expect([expired, revoked]).toEqual([[], []]);
  });
});
