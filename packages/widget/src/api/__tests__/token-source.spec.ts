import { describe, expect, it, vi } from 'vitest';
import { TokenSource } from '../token-source.js';

/** An unsigned token with only the claim the widget reads (`exp`); the widget never verifies tokens, the API does. */
const tokenExpiringAt = (seconds: number, tag = 'a'): string =>
  `${btoa(JSON.stringify({ alg: 'none' }))}.${btoa(JSON.stringify({ exp: seconds, tag })).replace(/=+$/, '')}.sig`;

describe('TokenSource', () => {
  it('asks the host once and reuses the token while it is valid', async () => {
    const getToken = vi.fn(() => tokenExpiringAt(2_000));
    const source = new TokenSource(getToken, () => 1_000_000);
    expect(await source.current()).toBe(tokenExpiringAt(2_000));
    expect(await source.current()).toBe(tokenExpiringAt(2_000));
    expect(getToken).toHaveBeenCalledTimes(1);
    expect(getToken).toHaveBeenCalledWith({ forceRefresh: false });
  });

  it('asks the host for a fresh token shortly before the current one expires', async () => {
    let now = 1_000_000;
    const getToken = vi.fn().mockReturnValueOnce(tokenExpiringAt(1_100, 'old')).mockReturnValueOnce(tokenExpiringAt(1_900, 'new'));
    const source = new TokenSource(getToken, () => now);
    await source.current();
    now = 1_075_000; // 25 s before expiry: inside the safety margin
    expect(await source.current()).toBe(tokenExpiringAt(1_900, 'new'));
    expect(getToken).toHaveBeenLastCalledWith({ forceRefresh: true });
  });

  it('forces a new token after the API refused the current one', async () => {
    const getToken = vi.fn().mockResolvedValueOnce(tokenExpiringAt(9_000, 'first')).mockResolvedValueOnce(tokenExpiringAt(9_000, 'second'));
    const source = new TokenSource(getToken, () => 1_000_000);
    await source.current();
    expect(await source.refresh()).toBe(tokenExpiringAt(9_000, 'second'));
    expect(getToken).toHaveBeenLastCalledWith({ forceRefresh: true });
  });

  it('shares one request to the host between concurrent calls', async () => {
    let release: (token: string) => void = () => undefined;
    const getToken = vi.fn(() => new Promise<string>((resolve) => (release = resolve)));
    const source = new TokenSource(getToken, () => 1_000_000);
    const both = Promise.all([source.current(), source.current()]);
    await vi.waitFor(() => expect(getToken).toHaveBeenCalled());
    release(tokenExpiringAt(9_000));
    expect(await both).toEqual([tokenExpiringAt(9_000), tokenExpiringAt(9_000)]);
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it('reuses a token whose expiry it cannot read until the API refuses it', async () => {
    const getToken = vi.fn(() => 'opaque-token');
    const source = new TokenSource(getToken, () => 1_000_000);
    await source.current();
    await source.current();
    expect(getToken).toHaveBeenCalledTimes(1);
  });

  it('asks again after the host failed to give a token', async () => {
    const getToken = vi.fn().mockRejectedValueOnce(new Error('host offline')).mockResolvedValueOnce(tokenExpiringAt(9_000));
    const source = new TokenSource(getToken, () => 1_000_000);
    await expect(source.current()).rejects.toThrow('host offline');
    expect(await source.current()).toBe(tokenExpiringAt(9_000));
  });

  it('refuses an empty token from the host', async () => {
    const source = new TokenSource(() => '  ', () => 1_000_000);
    await expect(source.current()).rejects.toThrow(TypeError);
  });

  it('asks again after the host threw at once instead of returning a promise', async () => {
    const getToken = vi.fn<(request: { forceRefresh: boolean }) => string>()
      .mockImplementationOnce(() => {
        throw new Error('host offline');
      })
      .mockReturnValueOnce(tokenExpiringAt(9_000));
    const source = new TokenSource(getToken, () => 1_000_000);
    await expect(source.current()).rejects.toThrow('host offline');
    expect(await source.current()).toBe(tokenExpiringAt(9_000));
  });
});
