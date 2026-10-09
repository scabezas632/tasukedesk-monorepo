import { TasukeApiError } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import { providerToken, Sessions, SignInError, withRateLimitRetry } from '../session.js';

const config = { api: 'http://api.test', idp: 'http://127.0.0.1:4010' };
const html = (token: string): string => `<form><input type="hidden" name="subject_token" value="${token}"></form>`;
const urlOf = (input: string | URL | Request): string => (typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);

describe('providerToken', () => {
  it('posts the identity to the chooser from its own origin and reads the token out of the page', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake: typeof fetch = (url, init) => {
      calls.push({ url: urlOf(url), init: init ?? {} });
      return Promise.resolve(new Response(html('signed.jwt.value'), { status: 200 }));
    };
    const token = await providerToken({ ...config, fetch: fake }, { subject: 'admin-local', email: 'a@example.test' });
    expect(token).toBe('signed.jwt.value');
    expect(calls[0]?.url).toBe('http://127.0.0.1:4010/tasuke/sso');
    expect((calls[0]?.init.headers as Record<string, string>).origin).toBe('http://127.0.0.1:4010');
    expect(calls[0]?.init.body).toBeInstanceOf(URLSearchParams);
    expect((calls[0]?.init.body as URLSearchParams).get('subject')).toBe('admin-local');
  });

  it('says the provider is not running when it cannot be reached', async () => {
    const down: typeof fetch = () => Promise.reject(new TypeError('fetch failed'));
    await expect(providerToken({ ...config, fetch: down }, { subject: 's', email: 'a@example.test' })).rejects.toThrow(/dev-idp/);
  });

  it('says so when the provider refuses', async () => {
    const refuses: typeof fetch = () => Promise.resolve(new Response('no', { status: 403 }));
    await expect(providerToken({ ...config, fetch: refuses }, { subject: 's', email: 'a@example.test' })).rejects.toThrow(/HTTP 403/);
  });
});

describe('Sessions', () => {
  function stack(options: { expiresIn: number; apiStatus?: number }) {
    const exchanges: number[] = [];
    const bearers: (string | null)[] = [];
    const fake: typeof fetch = (input, init) => {
      const url = urlOf(input);
      if (url.endsWith('/tasuke/sso')) return Promise.resolve(new Response(html(`token-${String(exchanges.length + 1)}`), { status: 200 }));
      if (url.endsWith('/auth/exchange')) {
        if (options.apiStatus !== undefined) return Promise.resolve(Response.json({ status: options.apiStatus, code: 'UNAUTHENTICATED' }, { status: options.apiStatus, headers: { 'content-type': 'application/problem+json' } }));
        exchanges.push(exchanges.length + 1);
        return Promise.resolve(Response.json({ accessToken: `access-${String(exchanges.length)}`, expiresIn: options.expiresIn, tokenType: 'Bearer' }));
      }
      bearers.push(new Headers(init?.headers).get('authorization'));
      return Promise.resolve(Response.json({ status: 'ok' }));
    };
    return { fake, exchanges, bearers };
  }

  it('signs in once and sends the access token as a bearer', async () => {
    const { fake, exchanges, bearers } = stack({ expiresIn: 900 });
    const client = await new Sessions({ ...config, fetch: fake }).signIn({ subject: 's', email: 'a@example.test' });
    await client.healthLive();
    await client.healthLive();
    expect(exchanges).toHaveLength(1);
    expect(bearers).toEqual(['Bearer access-1', 'Bearer access-1']);
  });

  it('exchanges again when the token is about to expire', async () => {
    const { fake, exchanges, bearers } = stack({ expiresIn: 30 });
    const client = await new Sessions({ ...config, fetch: fake }).signIn({ subject: 's', email: 'a@example.test' });
    await client.healthLive();
    expect(exchanges).toHaveLength(2);
    expect(bearers).toEqual(['Bearer access-2']);
  });

  it('renews once when several calls find the token about to expire', async () => {
    const { fake, exchanges } = stack({ expiresIn: 30 });
    const client = await new Sessions({ ...config, fetch: fake }).signIn({ subject: 's', email: 'a@example.test' });
    await Promise.all([client.healthLive(), client.healthLive(), client.healthLive()]);
    expect(exchanges).toHaveLength(2); // the sign-in and one renewal
  });

  it('says the API does not answer when the connection to it fails', async () => {
    const down: typeof fetch = (input) => (urlOf(input).endsWith('/tasuke/sso') ? Promise.resolve(new Response(html('t'), { status: 200 })) : Promise.reject(new TypeError('fetch failed')));
    await expect(new Sessions({ ...config, fetch: down }).signIn({ subject: 's', email: 'a@example.test' })).rejects.toThrow(/does not answer at http:\/\/api.test/);
  });

  it('explains a sign-in the API refuses, naming the subject and the variables to check but no token', async () => {
    const { fake } = stack({ expiresIn: 900, apiStatus: 401 });
    const attempt = new Sessions({ ...config, fetch: fake }).signIn({ subject: 'admin-local', email: 'a@example.test' });
    await expect(attempt).rejects.toThrow(SignInError);
    await expect(attempt).rejects.toThrow(/admin-local.*BOOTSTRAP_ADMIN_SUBJECT/s);
  });
});

describe('withRateLimitRetry', () => {
  const busy = (retryAfterSeconds?: number): TasukeApiError => new TasukeApiError({ status: 429, code: 'RATE_LIMITED', retryAfterSeconds });

  it('waits and tries again on 429, then answers', async () => {
    let calls = 0;
    const client = { ticketsGet: () => (++calls < 3 ? Promise.reject(busy(2)) : Promise.resolve('ok')) } as unknown as TasukeClient;
    const sleep = vi.fn(() => Promise.resolve());
    await expect((withRateLimitRetry(client, { sleep }) as unknown as { ticketsGet: () => Promise<string> }).ticketsGet()).resolves.toBe('ok');
    expect(sleep).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(2000);
  });

  it('gives up after the attempts and lets any other failure through at once', async () => {
    const always = { ticketsGet: () => Promise.reject(busy()) } as unknown as TasukeClient;
    await expect((withRateLimitRetry(always, { attempts: 2, sleep: () => Promise.resolve() }) as unknown as { ticketsGet: () => Promise<void> }).ticketsGet()).rejects.toMatchObject({ status: 429 });
    const sleep = vi.fn(() => Promise.resolve());
    const refused = { ticketsGet: () => Promise.reject(new TasukeApiError({ status: 403, code: 'FORBIDDEN' })) } as unknown as TasukeClient;
    await expect((withRateLimitRetry(refused, { sleep }) as unknown as { ticketsGet: () => Promise<void> }).ticketsGet()).rejects.toMatchObject({ status: 403 });
    expect(sleep).not.toHaveBeenCalled();
  });
});
