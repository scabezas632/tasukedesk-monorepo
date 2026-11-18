import { describe, expect, it, vi } from 'vitest';
import { createClient, TasukeApiError, TasukeNetworkError } from '../index.js';

type FetchMock = ReturnType<typeof vi.fn<typeof fetch>>;

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });

function mockFetch(respond: () => Response | Promise<Response> = () => json({ status: 'ok' })): FetchMock {
  return vi.fn<typeof fetch>(() => Promise.resolve(respond()));
}

const urlOf = (input: Parameters<typeof fetch>[0]): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

function lastCall(fetchMock: FetchMock): { url: string; init: RequestInit; headers: Headers } {
  const [input, init] = fetchMock.mock.calls.at(-1) ?? [];
  expect(input).toBeDefined();
  return { url: urlOf(input as Parameters<typeof fetch>[0]), init: init ?? {}, headers: new Headers(init?.headers) };
}

describe('createClient', () => {
  describe('requests', () => {
    it('calls baseUrl + path and returns the parsed body', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, fetch: fetchMock });

      await expect(client.healthLive()).resolves.toEqual({ status: 'ok' });

      const { url, init } = lastCall(fetchMock);
      expect(url).toBe('https://desk.example.com/v1/health');
      expect(init.method).toBe('GET');
    });

    it('tolerates trailing slashes in baseUrl', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com/api//', auth: { type: 'apiKey', key: 'k' }, fetch: fetchMock });
      await client.healthLive();
      expect(lastCall(fetchMock).url).toBe('https://desk.example.com/api/v1/health');
    });

    it('returns undefined for an empty success body', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => new Response(null, { status: 204 })),
      });
      await expect(client.healthLive()).resolves.toBeUndefined();
    });

    it('returns undefined for an empty body with a JSON content type', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => new Response('', { status: 200, headers: { 'content-type': 'application/json' } })),
      });
      await expect(client.healthLive()).resolves.toBeUndefined();
    });

    it('forwards per-call options such as an abort signal', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, fetch: fetchMock });
      const controller = new AbortController();
      await client.healthLive({ signal: controller.signal });
      expect(lastCall(fetchMock).init.signal).toBe(controller.signal);
    });
  });

  describe('bearer auth', () => {
    it('sends the token from a synchronous getToken', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 'tok-1' }, fetch: fetchMock });
      await client.healthLive();
      expect(lastCall(fetchMock).headers.get('authorization')).toBe('Bearer tok-1');
    });

    it('awaits an asynchronous getToken on every request', async () => {
      const fetchMock = mockFetch();
      let n = 0;
      const getToken = vi.fn(() => Promise.resolve(`tok-${++n}`));
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken }, fetch: fetchMock });
      await client.healthLive();
      expect(lastCall(fetchMock).headers.get('authorization')).toBe('Bearer tok-1');
      await client.healthLive();
      expect(lastCall(fetchMock).headers.get('authorization')).toBe('Bearer tok-2');
      expect(getToken).toHaveBeenCalledTimes(2);
    });

    it('does not send the API key header', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, fetch: fetchMock });
      await client.healthLive();
      expect(lastCall(fetchMock).headers.has('x-api-key')).toBe(false);
    });

    it('propagates a failing getToken without calling the network', async () => {
      const fetchMock = mockFetch();
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'bearer', getToken: () => Promise.reject(new Error('session expired')) },
        fetch: fetchMock,
      });
      await expect(client.healthLive()).rejects.toThrow('session expired');
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  // The widget talks as a customer: the token their product signed and the `product-key` of that product (ADR-0023). The key belongs to
  // the client, not to each call, so the call sites of a front never have to remember it.
  describe('productKey (the widget and the customer calls)', () => {
    const customer = (productKey: string | undefined, fetchMock: FetchMock) =>
      createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 'tok-1' }, ...(productKey === undefined ? {} : { productKey }), fetch: fetchMock });

    it('sends it in the product-key header on every call, with the bearer token', async () => {
      const fetchMock = mockFetch();
      const client = customer('acme-widget', fetchMock);
      await client.healthLive();
      await client.healthLive();
      for (const call of fetchMock.mock.calls) {
        const headers = new Headers(call[1]?.headers);
        expect([headers.get('product-key'), headers.get('authorization')]).toEqual(['acme-widget', 'Bearer tok-1']);
      }
    });

    it('sends nothing when there is none: a front that is not a widget (the admin panel) names no product', async () => {
      const fetchMock = mockFetch();
      await customer(undefined, fetchMock).healthLive();
      expect(lastCall(fetchMock).headers.has('product-key')).toBe(false);
    });

    it('lets a call name another one for itself: the header of the call is the more specific', async () => {
      const fetchMock = mockFetch();
      await customer('acme-widget', fetchMock).healthLive({ headers: { 'product-key': 'other-product' } });
      expect(lastCall(fetchMock).headers.get('product-key')).toBe('other-product');
    });

    it('adds no product-key to a call that names a group-key for itself: the two keys never travel together', async () => {
      const fetchMock = mockFetch();
      await customer('acme-widget', fetchMock).healthLive({ headers: { 'group-key': 'one-group' } });
      expect([lastCall(fetchMock).headers.get('group-key'), lastCall(fetchMock).headers.has('product-key')]).toEqual(['one-group', false]);
    });

    it('is refused with an API key: a key belongs to a product by itself, and a server never sends a widget key', () => {
      expect(() => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, productKey: 'acme-widget' })).toThrow(/bearer/);
    });

    it('is refused when it is blank, since a blank header would be taken for a client that named no product', () => {
      for (const productKey of ['', '   ']) expect(() => customer(productKey, mockFetch())).toThrow(/productKey/);
    });
  });

  // ADR-0116 §2: a product group's widget names its group instead, in the `group-key` header; the two keys never travel together.
  describe('groupKey (the widget of a product group)', () => {
    const group = (fetchMock: FetchMock) => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 'tok-1' }, groupKey: 'acme-group', fetch: fetchMock });

    it('sends it in the group-key header on every call, with the bearer token and no product-key', async () => {
      const fetchMock = mockFetch();
      await group(fetchMock).healthLive();
      const { headers } = lastCall(fetchMock);
      expect([headers.get('group-key'), headers.get('authorization'), headers.has('product-key')]).toEqual(['acme-group', 'Bearer tok-1', false]);
    });

    it('keeps a group-key or a product-key the call sets for itself, and never adds the other', async () => {
      const fetchMock = mockFetch();
      await group(fetchMock).healthLive({ headers: { 'product-key': 'one-product' } });
      expect([lastCall(fetchMock).headers.get('product-key'), lastCall(fetchMock).headers.has('group-key')]).toEqual(['one-product', false]);
      await group(fetchMock).healthLive({ headers: { 'group-key': 'other-group' } });
      expect(lastCall(fetchMock).headers.get('group-key')).toBe('other-group');
    });

    it('is refused together with a productKey, with an API key, or blank', () => {
      expect(() => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, productKey: 'p', groupKey: 'g' })).toThrow(/groupKey/);
      expect(() => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' }, groupKey: 'g' })).toThrow(/bearer/);
      for (const groupKey of ['', '   ']) expect(() => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'bearer', getToken: () => 't' }, groupKey })).toThrow(/groupKey/);
    });
  });

  describe('apiKey auth', () => {
    it('sends the key in the X-API-Key header and no Authorization header', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'sk_live_abc' }, fetch: fetchMock });
      await client.healthLive();
      const { headers } = lastCall(fetchMock);
      expect(headers.get('x-api-key')).toBe('sk_live_abc');
      expect(headers.has('authorization')).toBe(false);
    });
  });

  describe('no auth (the calls that open a session)', () => {
    it('sends neither an Authorization header nor an API key', async () => {
      const fetchMock = mockFetch();
      const client = createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'none' }, fetch: fetchMock });
      await client.healthLive();
      const { headers } = lastCall(fetchMock);
      expect(headers.has('authorization')).toBe(false);
      expect(headers.has('x-api-key')).toBe(false);
    });

    it('is refused together with a productKey, which only goes with a bearer token', () => {
      expect(() => createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'none' }, productKey: 'p' })).toThrow(TypeError);
    });
  });

  describe('errors', () => {
    it('turns an application/problem+json answer into a TasukeApiError', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(
          () =>
            new Response(
              JSON.stringify({
                type: 'https://desk.example.com/problems/concurrent-modification',
                title: 'Concurrent modification',
                status: 409,
                detail: 'Ticket t-1 was modified concurrently',
                instance: '/v1/health',
                code: 'CONCURRENT_MODIFICATION',
              }),
              { status: 409, headers: { 'content-type': 'application/problem+json' } },
            ),
        ),
      });
      const error = await client.healthLive().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TasukeApiError);
      expect(error).toMatchObject({ status: 409, code: 'CONCURRENT_MODIFICATION', instance: '/v1/health' });
    });

    it('turns a non-problem error into code UNKNOWN', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => new Response('<html>Bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })),
      });
      const error = await client.healthLive().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TasukeApiError);
      expect(error).toMatchObject({ status: 502, code: 'UNKNOWN' });
    });

    it('wraps a network failure in TasukeNetworkError with the cause', async () => {
      const cause = new TypeError('fetch failed');
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: vi.fn<typeof fetch>(() => Promise.reject(cause)),
      });
      const error = await client.healthLive().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TasukeNetworkError);
      expect((error as TasukeNetworkError).cause).toBe(cause);
      // No response arrived: the request may not have reached the server at all.
      expect((error as TasukeNetworkError).status).toBeUndefined();
    });

    const failingBody = (error: unknown) =>
      new Response(new ReadableStream({ pull: (controller) => controller.error(error) }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });

    it('wraps a body that fails mid-stream in TasukeNetworkError with the cause', async () => {
      const cause = new TypeError('terminated');
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => failingBody(cause)),
      });
      const error = await client.healthLive().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TasukeNetworkError);
      expect((error as TasukeNetworkError).cause).toBe(cause);
    });

    it('keeps the status of a success whose body could not be read, because the server did answer', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => failingBody(new TypeError('terminated'))),
      });
      const error = (await client.healthLive().catch((e: unknown) => e)) as TasukeNetworkError;
      expect(error).toBeInstanceOf(TasukeNetworkError);
      // A 2xx means the operation was very likely applied: callers must not blindly retry a non-idempotent write.
      expect(error.status).toBe(200);
      expect(error.message).toContain('could not be read');
    });

    it('lets an abort during the body read through untouched', async () => {
      const abort = new DOMException('aborted', 'AbortError');
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(() => failingBody(abort)),
      });
      await expect(client.healthLive()).rejects.toBe(abort);
    });

    it('turns an invalid JSON success body into TasukeNetworkError without echoing the body', async () => {
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: mockFetch(
          () => new Response('{"email":"canary@example.test"', { status: 200, headers: { 'content-type': 'application/json' } }),
        ),
      });
      const error = await client.healthLive().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(TasukeNetworkError);
      expect((error as TasukeNetworkError).status).toBe(200);
      expect(JSON.stringify([(error as Error).message, String((error as Error).cause)])).not.toContain('canary');
    });

    it('lets an abort through untouched', async () => {
      const abort = new DOMException('aborted', 'AbortError');
      const client = createClient({
        baseUrl: 'https://desk.example.com',
        auth: { type: 'apiKey', key: 'k' },
        fetch: vi.fn<typeof fetch>(() => Promise.reject(abort)),
      });
      await expect(client.healthLive()).rejects.toBe(abort);
    });
  });

  describe('isolation', () => {
    it('keeps the configuration of concurrent clients apart', async () => {
      const calls: Array<{ url: string; auth: string | null }> = [];
      const slow = (label: string, delayMs: number) =>
        vi.fn<typeof fetch>(async (input, init) => {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          calls.push({ url: urlOf(input), auth: new Headers(init?.headers).get('authorization') });
          return json({ status: 'ok', label });
        });
      const a = createClient({
        baseUrl: 'https://a.example.com',
        auth: { type: 'bearer', getToken: async () => { await new Promise((r) => setTimeout(r, 5)); return 'token-a'; } },
        fetch: slow('a', 1),
      });
      const b = createClient({ baseUrl: 'https://b.example.com', auth: { type: 'bearer', getToken: () => 'token-b' }, fetch: slow('b', 1) });

      await Promise.all([a.healthLive(), b.healthLive(), a.healthLive(), b.healthLive()]);

      expect(calls.filter((c) => c.url.startsWith('https://a.example.com')).map((c) => c.auth)).toEqual(['Bearer token-a', 'Bearer token-a']);
      expect(calls.filter((c) => c.url.startsWith('https://b.example.com')).map((c) => c.auth)).toEqual(['Bearer token-b', 'Bearer token-b']);
    });

    it('uses the global fetch when none is injected', async () => {
      const original = globalThis.fetch;
      const fetchMock = mockFetch();
      globalThis.fetch = fetchMock;
      try {
        await createClient({ baseUrl: 'https://desk.example.com', auth: { type: 'apiKey', key: 'k' } }).healthLive();
        expect(fetchMock).toHaveBeenCalledTimes(1);
      } finally {
        globalThis.fetch = original;
      }
    });
  });
});
