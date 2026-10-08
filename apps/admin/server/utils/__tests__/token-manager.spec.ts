import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { AgentSession } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { InvalidSessionAnswerError, SessionEndedError, createTokenManager } from '../token-manager';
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
    ['a 429', new TasukeApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 5 }), 1],
    ['a 503', new TasukeApiError({ status: 503, code: 'UNKNOWN' }), 2],
    ['a network failure', new TasukeNetworkError(new Error('down')), 2],
  ])('keeps the session on %s and tries again on the next request', async (_label, failure, calls) => {
    const refresh = fakeRefresh();
    refresh.mockRejectedValueOnce(failure);
    if (calls === 2) refresh.mockRejectedValueOnce(failure); // a 5xx or no answer is repeated once; a 429 is not
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBe(failure);
    expect(refresh).toHaveBeenCalledTimes(calls);
    const retry = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(retry.accessToken).toBe('at-2');
  });

  // R4 (amends ADR-0040): the API accepts the token it just retired once more, so a refresh whose answer was lost can be repeated. Network failures and 5xx are exactly those.
  describe('a refresh whose answer may have been lost', () => {
    it.each([
      ['a network failure', new TasukeNetworkError(new Error('socket hang up'))],
      ['a 502', new TasukeApiError({ status: 502 })],
      ['a 503', new TasukeApiError({ status: 503, code: 'UNKNOWN' })],
    ])('is repeated once with the same refresh token after %s, and the pair of the retry is kept', async (_label, failure) => {
      const refresh = fakeRefresh();
      refresh.mockRejectedValueOnce(failure);
      const { tokens: manage, clock } = manager(refresh);
      clock.now = T0 + 14 * 60_000;
      const result = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: '203.0.113.9' });
      expect(refresh.mock.calls).toEqual([
        ['rt-1', '203.0.113.9'],
        ['rt-1', '203.0.113.9'],
      ]);
      expect(result.refreshToken).toBe('rt-2');
    });

    it.each([
      ['a 401, which ends the session', new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' })],
      ['a 429, which says wait', new TasukeApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 5 })],
      ['a 409, a race the API settles itself', new TasukeApiError({ status: 409, code: 'CONCURRENT_MODIFICATION' })],
    ])('is not repeated after %s', async (_label, failure) => {
      const refresh = vi.fn(() => Promise.reject(failure));
      const { tokens: manage, clock } = manager(refresh);
      clock.now = T0 + 14 * 60_000;
      await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined }).catch(() => undefined);
      expect(refresh).toHaveBeenCalledOnce();
    });

    it('is repeated once only: the second failure is the answer', async () => {
      const failure = new TasukeNetworkError(new Error('down'));
      const refresh = vi.fn(() => Promise.reject(failure));
      const { tokens: manage, clock } = manager(refresh);
      clock.now = T0 + 14 * 60_000;
      await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBe(failure);
      expect(refresh).toHaveBeenCalledTimes(2);
    });

    it('is repeated for the whole session, not once per concurrent request', async () => {
      const refresh = fakeRefresh();
      refresh.mockRejectedValueOnce(new TasukeNetworkError(new Error('down')));
      const { tokens: manage, clock } = manager(refresh);
      clock.now = T0 + 14 * 60_000;
      const results = await Promise.all(Array.from({ length: 5 }, () => manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })));
      expect(refresh).toHaveBeenCalledTimes(2);
      expect(new Set(results.map((r) => r.refreshToken))).toEqual(new Set(['rt-2']));
    });

    it('ends the session when the repeated refresh is refused (401)', async () => {
      const refresh = fakeRefresh();
      refresh.mockRejectedValueOnce(new TasukeNetworkError(new Error('down'))).mockRejectedValueOnce(new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' }));
      const { tokens: manage, clock } = manager(refresh);
      clock.now = T0 + 14 * 60_000;
      await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBeInstanceOf(SessionEndedError);
    });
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

// F32: what the manager does with data it cannot trust.
describe('TokenManager and values that make no sense', () => {
  const answer = (overrides: Partial<AgentSession>): AgentSession => ({ accessToken: 'at-9', tokenType: 'Bearer', expiresIn: 900, refreshToken: 'rt-9', sessionExpiresAt: new Date(T0 + 10 * HOUR).toISOString(), ...overrides });

  it.each([
    ['a session end that is not a date', { sessionExpiresAt: 'soon' }],
    ['a session end that is already past', { sessionExpiresAt: new Date(T0 - 1000).toISOString() }],
    ['an access token that lives no time', { expiresIn: 0 }],
    ['a negative life', { expiresIn: -5 }],
    ['a life that is not a number', { expiresIn: Number.NaN }],
  ])('does not store a refresh answer with %s: it is a fault, not a session', async (_label, bad) => {
    const refresh = vi.fn().mockResolvedValueOnce(answer(bad));
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBeInstanceOf(InvalidSessionAnswerError);
    expect(manage.size()).toBe(0);
    // Nothing was remembered, and the in-flight refresh was forgotten: the next call asks again, with the token the session still holds.
    refresh.mockResolvedValueOnce(answer({}));
    const retry = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(retry.refreshToken).toBe('rt-9');
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(refresh.mock.calls[1]?.[0]).toBe('rt-1');
  });

  it.each([[Number.NaN], [Number.POSITIVE_INFINITY * 0]])('ends a session whose stored end is %s, without asking the API: a value that is not a time is not a future', async (end) => {
    const { tokens: manage, refresh } = manager();
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens({ sessionExpiresAt: end }), clientAddress: undefined })).rejects.toBeInstanceOf(SessionEndedError);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('refreshes when the stored access token expiry is not a number', async () => {
    const { tokens: manage, refresh } = manager();
    const result = await manage.fresh({ sessionId: 's1', tokens: tokens({ accessTokenExpiresAt: Number.NaN }), clientAddress: undefined });
    expect(refresh).toHaveBeenCalledOnce();
    expect(result.refreshToken).toBe('rt-2');
  });

  it('forgets a failed in-flight refresh at once: the next call is a new attempt, not the old failure', async () => {
    const failure = new TasukeNetworkError(new Error('down'));
    const refresh = fakeRefresh();
    refresh.mockRejectedValueOnce(failure).mockRejectedValueOnce(failure);
    const { tokens: manage, clock } = manager(refresh);
    clock.now = T0 + 14 * 60_000;
    await expect(manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined })).rejects.toBe(failure);
    const next = await manage.fresh({ sessionId: 's1', tokens: tokens(), clientAddress: undefined });
    expect(next.accessToken).toBe('at-2');
  });
});
