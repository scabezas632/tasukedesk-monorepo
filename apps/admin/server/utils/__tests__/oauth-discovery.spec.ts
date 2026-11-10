import { describe, expect, it, vi } from 'vitest';
import { OAUTH_DISCOVERY_PATHS, isOAuthDiscoveryPath, relayOAuthDiscovery } from '../oauth-discovery';
import type { OAuthDiscoveryRequest } from '../oauth-discovery';

const API = 'http://api:3000';
const METADATA = JSON.stringify({ issuer: 'https://acme.desk.example.com', authorization_endpoint: 'https://acme.desk.example.com/v1/oauth/authorize' });
const PATHS = [OAUTH_DISCOVERY_PATHS.authorizationServer, OAUTH_DISCOVERY_PATHS.protectedResource];

const asking = (overrides: Partial<OAuthDiscoveryRequest> = {}): OAuthDiscoveryRequest => ({
  apiUrl: API,
  path: OAUTH_DISCOVERY_PATHS.authorizationServer,
  method: 'GET',
  host: 'acme.desk.example.com',
  clientAddress: '203.0.113.9',
  ...overrides,
});

/** A stand-in for the API that answers every call with a fresh copy of one response. */
const apiAnswering = (answer: () => Response) => vi.fn<typeof globalThis.fetch>(() => Promise.resolve(answer()));

const metadataResponse = (): Response =>
  new Response(METADATA, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300',
      etag: 'W/"1a-abc"',
      'set-cookie': 'tracking=1; Path=/',
      'x-powered-by': 'Express',
      'access-control-allow-credentials': 'true',
    },
  });

const sentHeaders = (fetch: ReturnType<typeof apiAnswering>): Record<string, string> => Object.fromEntries(new Headers(fetch.mock.calls[0]?.[1]?.headers).entries());
const text = (body: Uint8Array): string => new TextDecoder().decode(body);

describe('the OAuth discovery documents the panel forwards to the API (ADR-0103 §8)', () => {
  it.each(PATHS)('asks the API for %s at the same path, naming only the visitor’s host and address', async (path) => {
    const fetch = apiAnswering(metadataResponse);
    await relayOAuthDiscovery(asking({ path }), { fetch });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe(`${API}${path}`);
    expect(init?.method).toBe('GET');
    expect(init?.redirect).toBe('error'); // a redirect would point at an address of the API's own network
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(sentHeaders(fetch)).toEqual({ 'x-forwarded-host': 'acme.desk.example.com', 'x-forwarded-for': '203.0.113.9' }); // never a cookie or a token
  });

  it('joins the path to an API address written with a trailing slash, as the SDK does', async () => {
    const fetch = apiAnswering(metadataResponse);
    await relayOAuthDiscovery(asking({ apiUrl: `${API}/` }), { fetch });
    expect(fetch.mock.calls[0]?.[0]).toBe(`${API}/.well-known/oauth-authorization-server`);
  });

  it('names neither a host nor an address it does not know', async () => {
    const fetch = apiAnswering(metadataResponse);
    await relayOAuthDiscovery(asking({ host: undefined, clientAddress: undefined }), { fetch });
    expect(sentHeaders(fetch)).toEqual({});
  });

  it('answers with the API’s status, content type, cache headers and body as they are, and nothing else of its answer', async () => {
    const answer = await relayOAuthDiscovery(asking(), { fetch: apiAnswering(metadataResponse) });
    expect(answer.kind).toBe('ANSWERED');
    if (answer.kind !== 'ANSWERED') return;
    expect(answer.status).toBe(200);
    expect(answer.headers).toEqual({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300', etag: 'W/"1a-abc"' });
    expect(text(answer.body)).toBe(METADATA);
  });

  it.each([
    [404, {}],
    [429, { 'retry-after': '7' }],
    [503, {}],
  ])('passes a refusal of the API through as it is: %i', async (status, extra) => {
    const problem = JSON.stringify({ type: 'about:blank', title: 'Refused', status, code: 'REFUSED' });
    const fetch = apiAnswering(() => new Response(problem, { status, headers: { 'content-type': 'application/problem+json', ...extra } }));
    const answer = await relayOAuthDiscovery(asking(), { fetch });
    expect(answer).toEqual({ kind: 'ANSWERED', status, headers: { 'content-type': 'application/problem+json', ...extra }, body: new TextEncoder().encode(problem) });
  });

  it('asks with HEAD for a HEAD, and answers the headers with an empty body', async () => {
    const fetch = apiAnswering(() => new Response(null, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } }));
    const answer = await relayOAuthDiscovery(asking({ method: 'HEAD' }), { fetch });
    expect(fetch.mock.calls[0]?.[1]?.method).toBe('HEAD');
    expect(answer).toEqual({ kind: 'ANSWERED', status: 200, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' }, body: new Uint8Array() });
  });

  it.each([
    ['the API cannot be reached', () => Promise.reject(new TypeError('fetch failed'))],
    ['the API takes too long', () => Promise.reject(new DOMException('The operation was aborted due to timeout', 'TimeoutError'))],
    ['the API redirects', () => Promise.reject(new TypeError('fetch failed', { cause: new Error('unexpected redirect') }))],
    [
      'the body breaks on the way',
      () =>
        Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new Error('socket hang up'));
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          ),
        ),
    ],
  ])('says the API is unreachable when %s', async (_, answer) => {
    const fetch = vi.fn<typeof globalThis.fetch>(answer);
    expect(await relayOAuthDiscovery(asking(), { fetch })).toEqual({ kind: 'UNREACHABLE' });
  });
});

describe('which paths are discovery documents', () => {
  it.each(PATHS)('%s is one', (path) => expect(isOAuthDiscoveryPath(path)).toBe(true));

  it.each([
    '/.well-known/openid-configuration',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/v1/mcp/slack',
    '/.well-known/oauth-authorization-server/v1/mcp',
    '/.well-known/jwks.json',
    '/v1/.well-known/oauth-authorization-server',
  ])('%s is not', (path) => expect(isOAuthDiscoveryPath(path)).toBe(false));
});
