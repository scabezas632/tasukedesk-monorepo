import { beforeEach, describe, expect, it } from 'vitest';
import { LINEAR_ENDPOINTS } from '../linear.config.js';
import { LINEAR_SCOPES, LinearOAuthClient } from '../linear-oauth.client.js';

const NOW = new Date('2026-11-26T12:00:00.000Z');
const oauth = { clientId: 'linear-client', clientSecret: 'linear-secret', redirectUri: 'https://desk.example.com/integrations/linear/callback' };

interface Sent {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: string;
}

/** A fetch that answers what the test queues and remembers every request (never a real call). */
class FakeFetch {
  readonly sent: Sent[] = [];
  private readonly answers: Array<Response | Error> = [];

  answer(status: number, body: unknown, headers: Record<string, string> = {}): this {
    this.answers.push(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } }));
    return this;
  }

  fail(): this {
    this.answers.push(new TypeError('fetch failed'));
    return this;
  }

  readonly fetch = (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    this.sent.push({ url: input instanceof Request ? input.url : input.toString(), method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers).entries()), body: typeof init?.body === 'string' ? init.body : '' });
    const next = this.answers.shift();
    if (next === undefined) return Promise.reject(new Error('FakeFetch: nothing queued'));
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  };

  form(index = 0): Record<string, string> {
    return Object.fromEntries(new URLSearchParams(this.sent[index]?.body ?? ''));
  }
}

const tokenBody = { access_token: 'access-1', token_type: 'Bearer', expires_in: 86_399, scope: ['read', 'write'], refresh_token: 'refresh-1' };

/** ADR-0124 §1: Tasuke as the OAuth client of the installation's Linear app. */
describe('LinearOAuthClient', () => {
  let http: FakeFetch;
  let client: LinearOAuthClient;

  beforeEach(() => {
    http = new FakeFetch();
    client = new LinearOAuthClient({ oauth, endpoints: LINEAR_ENDPOINTS }, http.fetch);
  });

  it('is not configured without an OAuth app', () => {
    expect(client.configured).toBe(true);
    expect(new LinearOAuthClient({ oauth: undefined, endpoints: LINEAR_ENDPOINTS }, http.fetch).configured).toBe(false);
  });

  it('builds the consent URL with actor=app, PKCE S256, the scopes and the panel callback', () => {
    const url = new URL(client.authorizationUrl({ state: 'the-state', codeChallenge: 'the-challenge' }));

    expect(`${url.origin}${url.pathname}`).toBe('https://linear.app/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: 'linear-client',
      redirect_uri: oauth.redirectUri,
      response_type: 'code',
      scope: 'read,write,issues:create,comments:create',
      state: 'the-state',
      actor: 'app',
      code_challenge: 'the-challenge',
      code_challenge_method: 'S256',
      prompt: 'consent',
    });
    expect(LINEAR_SCOPES).toBe('read,write,issues:create,comments:create');
  });

  describe('exchange', () => {
    it('redeems the code with the verifier and the client secret, form-encoded', async () => {
      http.answer(200, tokenBody);

      expect(await client.exchange({ code: 'the-code', codeVerifier: 'the-verifier' }, NOW)).toEqual({ kind: 'OK', accessToken: 'access-1', refreshToken: 'refresh-1', expiresInSeconds: 86_399 });
      expect(http.sent[0]).toMatchObject({ url: LINEAR_ENDPOINTS.tokenUrl, method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' } });
      expect(http.form()).toEqual({ grant_type: 'authorization_code', code: 'the-code', redirect_uri: oauth.redirectUri, client_id: 'linear-client', client_secret: 'linear-secret', code_verifier: 'the-verifier' });
    });

    it('answers a grant without a refresh token with null', async () => {
      http.answer(200, { ...tokenBody, refresh_token: undefined });
      expect(await client.exchange({ code: 'c', codeVerifier: 'v' }, NOW)).toMatchObject({ kind: 'OK', refreshToken: null });
    });

    it.each([
      ['a refused code (400)', () => http.answer(400, { error: 'invalid_grant' }), { kind: 'REJECTED' }],
      ['a failing Linear (500)', () => http.answer(500, {}), { kind: 'UNAVAILABLE' }],
      ['a network failure', () => http.fail(), { kind: 'UNAVAILABLE' }],
      ['an answer without an access token', () => http.answer(200, { refresh_token: 'r' }), { kind: 'UNAVAILABLE' }],
      ['a rate limit with Retry-After', () => http.answer(429, { errors: [{ extensions: { code: 'RATELIMITED' } }] }, { 'retry-after': '30' }), { kind: 'UNAVAILABLE', retryAt: new Date(NOW.getTime() + 30_000) }],
    ])('maps %s', async (_, arrange, expected) => {
      arrange();
      expect(await client.exchange({ code: 'c', codeVerifier: 'v' }, NOW)).toEqual(expected);
    });
  });

  describe('refresh', () => {
    it('answers the rotated pair', async () => {
      http.answer(200, { ...tokenBody, access_token: 'access-2', refresh_token: 'refresh-2' });

      expect(await client.refresh('refresh-1', NOW)).toEqual({ kind: 'OK', accessToken: 'access-2', refreshToken: 'refresh-2', expiresInSeconds: 86_399 });
      expect(http.form()).toEqual({ grant_type: 'refresh_token', refresh_token: 'refresh-1', client_id: 'linear-client', client_secret: 'linear-secret' });
    });

    it.each([
      ['invalid_grant as revoked', () => http.answer(400, { error: 'invalid_grant' }), { kind: 'REVOKED' }],
      ['another 400 as unavailable', () => http.answer(400, { error: 'invalid_request' }), { kind: 'UNAVAILABLE' }],
      ['a refused client (401 invalid_client) as a rejected client, never transient', () => http.answer(401, { error: 'invalid_client' }), { kind: 'CLIENT_REJECTED' }],
      ['a 401 without a body as a rejected client', () => http.answer(401, {}), { kind: 'CLIENT_REJECTED' }],
      ['a 400 invalid_client as a rejected client', () => http.answer(400, { error: 'invalid_client' }), { kind: 'CLIENT_REJECTED' }],
      ['a rate limit as unavailable until Retry-After', () => http.answer(429, {}, { 'retry-after': '120' }), { kind: 'UNAVAILABLE', retryAt: new Date(NOW.getTime() + 120_000) }],
      ['a Retry-After HTTP date as that instant', () => http.answer(503, {}, { 'retry-after': 'Thu, 26 Nov 2026 12:10:00 GMT' }), { kind: 'UNAVAILABLE', retryAt: new Date('2026-11-26T12:10:00.000Z') }],
      ['an unreadable Retry-After as unavailable without a time', () => http.answer(503, {}, { 'retry-after': 'soon' }), { kind: 'UNAVAILABLE' }],
      ['a blank Retry-After as unavailable without a time', () => http.answer(503, {}, { 'retry-after': '  ' }), { kind: 'UNAVAILABLE' }],
      ['an answer without the rotated refresh token as unavailable', () => http.answer(200, { ...tokenBody, refresh_token: undefined }), { kind: 'UNAVAILABLE' }],
      ['a network failure as unavailable', () => http.fail(), { kind: 'UNAVAILABLE' }],
    ])('maps %s', async (_, arrange, expected) => {
      arrange();
      expect(await client.refresh('refresh-1', NOW)).toEqual(expected);
    });
  });

  describe('revoke', () => {
    it.each([
      ['200', true, 200, {}],
      ['a 400 for a token Linear already forgot (invalid_token)', true, 400, { error: 'invalid_token' }],
      ['a 400 for a token Linear already forgot (invalid_grant)', true, 400, { error: 'invalid_grant' }],
      ['a 400 without a reason', false, 400, {}],
      ['a malformed request (400 invalid_request)', false, 400, { error: 'invalid_request' }],
      ['an unsupported hint (400 unsupported_token_type)', false, 400, { error: 'unsupported_token_type' }],
      ['a refused client (400 invalid_client)', false, 400, { error: 'invalid_client' }],
      ['401', false, 401, {}],
      ['500', false, 500, {}],
    ])('answers %s as revoked: %s', async (_, revoked, status, body) => {
      http.answer(status, body);

      expect(await client.revoke('refresh-1', 'refresh_token')).toBe(revoked);
      expect(http.sent[0]?.url).toBe(LINEAR_ENDPOINTS.revokeUrl);
      expect(http.form()).toEqual({ token: 'refresh-1', token_type_hint: 'refresh_token' });
    });

    it('never throws on a network failure', async () => {
      http.fail();
      expect(await client.revoke('access-1', 'access_token')).toBe(false);
    });
  });

  describe('readWorkspace', () => {
    const answer = { data: { viewer: { id: 'app-user-1' }, organization: { id: 'org-1', name: 'Acme', urlKey: 'acme' } } };

    it('reads the app actor and the workspace with the bearer token', async () => {
      http.answer(200, answer);

      expect(await client.readWorkspace('access-1', NOW)).toEqual({ kind: 'OK', appActorId: 'app-user-1', workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' } });
      expect(http.sent[0]).toMatchObject({ url: LINEAR_ENDPOINTS.graphqlUrl, method: 'POST', headers: { authorization: 'Bearer access-1', 'content-type': 'application/json' } });
      expect(JSON.parse(http.sent[0]?.body ?? '{}')).toEqual({ query: expect.stringMatching(/viewer\s*\{\s*id\s*\}[\s\S]*organization\s*\{\s*id\s+name\s+urlKey\s*\}/) as unknown });
    });

    it.each([
      ['a refused token (401)', () => http.answer(401, {}), { kind: 'REJECTED' }],
      ['a rate limit (429)', () => http.answer(429, {}, { 'retry-after': '5' }), { kind: 'UNAVAILABLE', retryAt: new Date(NOW.getTime() + 5000) }],
      ['a rate limit inside a 400 GraphQL answer', () => http.answer(400, { errors: [{ message: 'x', extensions: { code: 'RATELIMITED' } }] }), { kind: 'UNAVAILABLE' }],
      ['a failing Linear (502)', () => http.answer(502, {}), { kind: 'UNAVAILABLE' }],
      ['a network failure', () => http.fail(), { kind: 'UNAVAILABLE' }],
      ['an answer without the organization', () => http.answer(200, { data: { viewer: { id: 'app-user-1' } } }), { kind: 'UNEXPECTED' }],
      ['a GraphQL error', () => http.answer(200, { errors: [{ message: 'no' }] }), { kind: 'UNEXPECTED' }],
    ])('maps %s', async (_, arrange, expected) => {
      arrange();
      expect(await client.readWorkspace('access-1', NOW)).toEqual(expected);
    });
  });
});
