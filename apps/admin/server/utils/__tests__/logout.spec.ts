import { afterEach, describe, expect, it, vi } from 'vitest';
import { logout } from '../logout';
import type { LogoutSteps } from '../logout';

function steps(overrides: Partial<LogoutSteps> = {}): LogoutSteps & { revoke: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> } {
  return {
    refreshToken: () => Promise.resolve('rt-1'),
    clientAddress: () => '203.0.113.7',
    revoke: vi.fn(() => Promise.resolve()),
    end: vi.fn(() => Promise.resolve()),
    ...overrides,
  } as LogoutSteps & { revoke: ReturnType<typeof vi.fn>; end: ReturnType<typeof vi.fn> };
}

describe('logout', () => {
  afterEach(() => vi.restoreAllMocks());

  it('revokes the API session with the refresh token and the address of the end user, then ends the panel session', async () => {
    const s = steps();
    await logout(s);
    expect(s.revoke).toHaveBeenCalledWith('rt-1', '203.0.113.7');
    expect(s.end).toHaveBeenCalledOnce();
  });

  it('revokes nothing when there is no refresh token, and still ends the session', async () => {
    const s = steps({ refreshToken: () => Promise.resolve(undefined) });
    await logout(s);
    expect(s.revoke).not.toHaveBeenCalled();
    expect(s.end).toHaveBeenCalledOnce();
  });

  // F45: logout must always clear the cookie. The revocation is best effort, whatever goes wrong on the way to it.
  it.each([
    ['the address cannot be resolved (a malformed NUXT_TRUSTED_PROXY_HOPS)', { clientAddress: () => { throw new Error('Invalid configuration: NUXT_TRUSTED_PROXY_HOPS'); } }],
    ['the revocation throws', { revoke: () => Promise.reject(new Error('the API is down')) }],
    ['the session cannot be read', { refreshToken: () => Promise.reject(new Error('unreadable')) }],
  ] as const)('still ends the session when %s', async (_label, failure) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const s = steps(failure);
    await expect(logout(s)).resolves.toBeUndefined();
    expect(s.end).toHaveBeenCalledOnce();
  });

  it('logs a constant key for the skipped revocation, never the error (it may name the configuration)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await logout(steps({ clientAddress: () => { throw new Error('secret detail'); } }));
    expect(warn).toHaveBeenCalledWith('logout_revocation_skipped');
  });
});
