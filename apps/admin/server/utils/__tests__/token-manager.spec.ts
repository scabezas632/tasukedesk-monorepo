import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { AgentSession } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { SessionEndedError, createTokenManager } from '../token-manager';
import type { SessionTokens } from '../token-manager';

const T0 = Date.parse('2030-01-01T00:00:00Z');
const HOUR = 3_600_000;

function tokens(overrides: Partial<SessionTokens> = {}): SessionTokens {
  return { accessToken: 'at-1', accessTokenExpiresAt: T0 + 15 * 60_000, refreshToken: 'rt-1', sessionExpiresAt: T0 + 10 * HOUR, ...overrides };
}

/** A fake API: every refresh answers a numbered pair, after a tick so that callers can overlap. */
function fakeRefresh() {
  let n = 1;
  const refresh = vi.fn<(refreshToken: string, clientAddress: string | undefined) => Promise<AgentSession>>(async () => {
    await Promise.resolve();
    n += 1;
    return { accessToken: `at-${n}`, tokenType: 'Bearer', expiresIn: 900, refreshToken: `rt-${n}`, sessionExpiresAt: new Date(T0 + 10 * HOUR).toISOString() };
  });
  return refresh;
}

function manager(refresh = fakeRefresh(), clock = { now: T0 }) {
  return { refresh, clock, tokens: createTokenManager({ refresh, now: () => clock.now }) };
}

describe('TokenManager.fresh', () => {
  it('returns the tokens it was given while the access token has time left, without calling the API', async () => {
    const { tokens: manage, refresh } = manager();
    const result = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: '203.0.113.9' });
    expect(result).toEqual(tokens());
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes a little before the access token expires and returns the new pair', async () => {
    const { tokens: manage, refresh, clock } = manager();
    clock.now = T0 + 14 * 60_000; // one minute left: inside the margin
    const result = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: '203.0.113.9' });
    expect(refresh).toHaveBeenCalledOnce();
    expect(refresh).toHaveBeenCalledWith('rt-1', '203.0.113.9');
    expect(result).toEqual({ accessToken: 'at-2', accessTokenExpiresAt: clock.now + 900_000, refreshToken: 'rt-2', sessionExpiresAt: T0 + 10 * HOUR });
  });

  it('runs one refresh for concurrent requests of the same session, so the token rotates once', async () => {
    const { tokens: manage, refresh, clock } = manager();
    clock.now = T0 + 14 * 60_000;
    const results = await Promise.all(Array.from({ length: 8 }, () => manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })));
    expect(refresh).toHaveBeenCalledOnce();
    expect(new Set(results.map((r) => r.refreshToken))).toEqual(new Set(['rt-2']));
  });

  it('does not make sessions wait for each other', async () => {
    const { tokens: manage, refresh, clock } = manager();
    clock.now = T0 + 14 * 60_000;
    await Promise.all([
      manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined }),
      manage.fresh({ sessionId: 's2', tokens: tokens({ refreshToken: 'other' }), clientAddress: undefined }),
    ]);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('answers a request that still carries the retired pair with the new one, instead of presenting a retired token', async () => {
    const { tokens: manage, refresh, clock } = manager();
    clock.now = T0 + 14 * 60_000;
    const first = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    // The browser had not stored the new cookie yet: its next request arrives with the old pair.
    const second = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(second).toEqual(first);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('forces a refresh when asked, even with time left (the API said 401 to a token that looked valid)', async () => {
    const { tokens: manage, refresh } = manager();
    const result = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined, force: true });
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.accessToken).toBe('at-2');
  });

  it('ends the session, without calling the API, once its absolute limit has passed', async () => {
    const { tokens: manage, refresh, clock } = manager();
    clock.now = T0 + 11 * HOUR;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBeInstanceOf(SessionEndedError);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('ends the session when the API refuses the refresh token (401)', async () => {
    const refresh = vi.fn(() => Promise.reject(new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' })));
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBeInstanceOf(SessionEndedError);
  });

  it.each([
    ['a 429', new TasukeApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 5 })],
    ['a 503', new TasukeApiError({ status: 503, code: 'UNKNOWN' })],
    ['a network failure', new TasukeNetworkError(new Error('down'))],
  ])('keeps the session on %s and tries again on the next request', async (_label, failure) => {
    const refresh = fakeRefresh();
    refresh.mockRejectedValueOnce(failure);
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBe(failure);
    const retry = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(retry.accessToken).toBe('at-2');
  });

  it('lets every waiter of a failed refresh see the failure, once', async () => {
    const failure = new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' });
    const refresh = vi.fn(() => Promise.reject(failure));
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    const settled = await Promise.allSettled([1, 2, 3].map(() => manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })));
    expect(refresh).toHaveBeenCalledOnce();
    expect(settled.every((r) => r.status === 'rejected' && r.reason instanceof SessionEndedError)).toBe(true);
  });

  it('forgets a session that ended, so a new login with the same id starts clean', async () => {
    const refresh = fakeRefresh();
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    manage.forget('s1');
    await manage.fresh({ sessionId: 's1', tokens: tokens({ refreshToken: 'rt-1' }), clientAddress: undefined });
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('drops what it remembers of sessions that are over, so the table cannot grow without bound', async () => {
    const answer = (sessionEndsAt: number, n: number): AgentSession => ({ accessToken: `at-${n}`, tokenType: 'Bearer', expiresIn: 900, refreshToken: `rt-${n}`, sessionExpiresAt: new Date(sessionEndsAt).toISOString() });
    const refresh = vi.fn<(refreshToken: string, clientAddress: string | undefined) => Promise<AgentSession>>();
    refresh.mockResolvedValueOnce(answer(T0 + 20 * 60_000, 2)).mockResolvedValueOnce(answer(T0 + 10 * HOUR, 3));
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(manage.size()).toBe(1);
    clock.now = T0 + 3 * HOUR; // s1 ended at T0 + 20 minutes
    await manage.fresh({ sessionId: 's2', tokens: tokens({ accessTokenExpiresAt: T0 + 4 * HOUR }), clientAddress: undefined, force: true });
    expect(manage.size()).toBe(1);
  });
});
