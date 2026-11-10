import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setup, url } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { Jar, login, mutate, panelOrigin, send } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * ADR-0103 §2, §7, §8: the panel's face of an MCP authorization, as a browser meets it: the built Nuxt server against a stand-in for the API. The browser carries
 * the transaction reference in the consent URL and the API's binding cookie of that transaction; the BFF forwards the cookie's value in `x-tasuke-mcp-browser` on
 * every consent call, starts the sign-in with the purpose of the transaction, recognises the return of that sign-in from its own sealed state (never from the
 * query), binds the identity WITHOUT opening a panel session, keeps the CSRF token of the consent in a sealed cookie and answers only where to send the browser.
 * Every refusal is the one generic error, with a reference, whatever failed.
 */
const api = await startFakeApi();
afterAll(() => api.close());

const SSO_URL = 'http://127.0.0.1:4010/tasuke/sso';
await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([
      { name: 'dev-idp', label: 'Development', ssoUrl: SSO_URL },
      { name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' },
    ]),
  }),
});

const T = 'tXn0aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-AB';
const BINDING = 'b1nd1ngB1nd1ngB1nd1ngB1nd1ngB1nd1ngB1nd1ngX';
const BINDING_COOKIE = `__Host-tasuke-mcp-authorization-${T.slice(0, 12)}`;
const CSRF = 'csrf-token-the-api-shows-once-0123456789';
const CLAUDE = 'https://claude.ai/api/mcp/auth_callback?code=c0de&state=st&iss=https%3A%2F%2Facme';
const base = `/v1/oauth/transactions/${T}`;
const consentView = {
  status: 'AWAITING_SIGN_IN',
  clientName: 'Claude',
  redirectHost: 'claude.ai',
  organizationName: 'Acme',
  agentName: null,
  scopes: ['mcp:tickets'],
  expiresAt: '2026-11-08T12:10:00.000Z',
};

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const callsTo = (path: string) => api.calls.filter((call) => call.path === path);
const OPENED_A_SESSION = ['/v1/auth/sessions', '/v1/auth/oidc/sessions', '/v1/me'];

/** The browser of an agent whose AI client just sent it to `/v1/oauth/authorize`: it holds the API's binding cookie of the transaction. */
function authorizingBrowser(): Jar {
  const jar = new Jar();
  jar.set(BINDING_COOKIE, BINDING);
  return jar;
}

/** A top-level navigation, as the browser makes when the API redirects it to the panel. */
function navigate(path: string, cookie = ''): Promise<{ status: number; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url(path));
    const req = request(
      { host: target.hostname, port: target.port, path: target.pathname + target.search, headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html', ...(cookie === '' ? {} : { cookie }) } },
      (response) => {
        response.resume();
        response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const stubSignIn = (): void =>
  api.stub('POST', `${base}/sign-in`, {
    status: 201,
    body: { authorizationUrl: 'http://127.0.0.1:4010/oidc/authorize?response_type=code&state=mcp-state-1', expiresAt: '2026-11-08T12:10:00.000Z' },
  });

/** Signs in for the transaction through the code-flow provider and comes back from it; answers the callback's response. */
async function signInWithOidc(jar: Jar, code = 'good'): Promise<Response> {
  stubSignIn();
  api.stub('POST', `${base}/identity`, { status: 200, body: { csrfToken: CSRF } });
  const started = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
  expect(started.status).toBe(200);
  return send(jar, `/auth/oidc/callback?${new URLSearchParams({ state: 'mcp-state-1', code }).toString()}`);
}

/** Every text the browser received in a response: what page JavaScript could ever read. */
async function visible(response: Response): Promise<string> {
  return `${await response.clone().text()} ${response.headers.get('location') ?? ''}`;
}

beforeEach(() => {
  api.reset();
  api.stub('GET', base, { status: 200, body: consentView });
});

describe('reading the consent of a transaction', () => {
  it('forwards the value of the binding cookie of THAT transaction in x-tasuke-mcp-browser and answers what the API answered, without a panel session', async () => {
    const response = await send(authorizingBrowser(), `/api/oauth/transactions/${T}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(consentView);
    const call = callTo('GET', base);
    expect(call?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
    expect(call?.headers.authorization).toBeUndefined();
  });

  it('never forwards the binding cookie of another transaction', async () => {
    const jar = new Jar();
    jar.set(`__Host-tasuke-mcp-authorization-${'Z'.repeat(12)}`, BINDING);
    const response = await send(jar, `/api/oauth/transactions/${T}`);
    expect(response.status).toBe(400);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['a reference that is not one', '/api/oauth/transactions/short'],
    ['a reference with markup', `/api/oauth/transactions/${'a'.repeat(40)}%3Cb%3E`],
  ])('refuses %s with the generic error, without asking the API', async (_label, path) => {
    const response = await send(authorizingBrowser(), path);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: { code: 'MCP_AUTHORIZATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [400, 'MCP_AUTHORIZATION_FAILED'],
    [429, 'RATE_LIMITED'],
    [500, 'UNKNOWN'],
    [422, 'VALIDATION_FAILED'],
  ])('answers a %i %s of the API with the ONE generic error and a reference, never the API’s code or detail', async (status, code) => {
    api.stub('GET', base, { status, code, detail: 'BROWSER_MISMATCH leaked detail' });
    const response = await send(authorizingBrowser(), `/api/oauth/transactions/${T}`);
    expect(response.status).toBe(400);
    const body = (await response.json()) as { data: Record<string, unknown> };
    expect(body.data).toEqual({ code: 'MCP_AUTHORIZATION_FAILED', reference: expect.stringMatching(/^[0-9A-HJKMNP-TV-Z]{8}$/) as unknown });
    expect(JSON.stringify(body)).not.toContain('BROWSER_MISMATCH');
  });

  it('is the generic error, without asking the API, in a browser that holds no binding cookie', async () => {
    const response = await send(new Jar(), `/api/oauth/transactions/${T}`);
    expect(response.status).toBe(400);
    expect(api.calls).toHaveLength(0);
  });
});

describe('signing in for the authorization through a provider of the code flow', () => {
  it('starts the sign-in of the transaction at the API with the panel’s registered callback and the binding, and answers where to send the browser', async () => {
    stubSignIn();
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ location: 'http://127.0.0.1:4010/oidc/authorize?response_type=code&state=mcp-state-1' });
    const call = callTo('POST', `${base}/sign-in`);
    expect(call?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
    expect(call?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
    expect(callsTo('/v1/auth/oidc/authorizations')).toHaveLength(0);
  });

  it('binds the identity the provider returned to the transaction and opens NO panel session', async () => {
    const jar = authorizingBrowser();
    const response = await signInWithOidc(jar);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/oauth/consent?transaction=${T}`);
    const bind = callTo('POST', `${base}/identity`);
    expect(bind?.body).toEqual({ state: 'mcp-state-1', code: 'good' });
    expect(bind?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
    for (const path of OPENED_A_SESSION) expect(callsTo(path)).toHaveLength(0);
    expect((await send(jar, '/api/me')).status).toBe(401);
  });

  it('keeps the CSRF token of the consent in a sealed cookie: no answer the browser reads carries it', async () => {
    const jar = authorizingBrowser();
    const callback = await signInWithOidc(jar);
    expect(await visible(callback)).not.toContain(CSRF);
    for (const line of callback.headers.getSetCookie()) expect(line).not.toContain(CSRF);
    const consent = await send(jar, `/api/oauth/transactions/${T}`);
    expect(await visible(consent)).not.toContain(CSRF);
  });

  it('a return with a state this browser was not given is the generic error page, without asking the API', async () => {
    const jar = authorizingBrowser();
    stubSignIn();
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    api.clearCalls();
    const response = await send(jar, `/auth/oidc/callback?${new URLSearchParams({ state: 'another-state', code: 'good' }).toString()}`);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(/^\/oauth\/error\?reference=[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(api.calls).toHaveLength(0);
  });

  it('a provider that answers with an error (the person cancelled) is the generic error page', async () => {
    const jar = authorizingBrowser();
    stubSignIn();
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    const response = await send(jar, '/auth/oidc/callback?error=access_denied&state=mcp-state-1');
    expect(response.headers.get('location')).toMatch(/^\/oauth\/error\?reference=/);
    expect(callsTo(`${base}/identity`)).toHaveLength(0);
  });

  it('a refused bind is the generic error page, and still no panel session', async () => {
    const jar = authorizingBrowser();
    stubSignIn();
    api.stub('POST', `${base}/identity`, { status: 400, code: 'MCP_AUTHORIZATION_FAILED' });
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    const response = await send(jar, `/auth/oidc/callback?${new URLSearchParams({ state: 'mcp-state-1', code: 'good' }).toString()}`);
    expect(response.headers.get('location')).toMatch(/^\/oauth\/error\?reference=/);
    for (const path of OPENED_A_SESSION) expect(callsTo(path)).toHaveLength(0);
  });

  it.each([
    ['no token', {}],
    ['a token that is not text', { csrfToken: 42 }],
    ['an empty token', { csrfToken: '' }],
    ['a token longer than the API takes back', { csrfToken: 'x'.repeat(257) }],
  ])('a bind that answers %s is the generic error page, and nothing is sealed for the decision', async (_label, body) => {
    const jar = authorizingBrowser();
    stubSignIn();
    api.stub('POST', `${base}/identity`, { status: 200, body });
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    const response = await send(jar, `/auth/oidc/callback?${new URLSearchParams({ state: 'mcp-state-1', code: 'good' }).toString()}`);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toMatch(/^\/oauth\/error\?reference=[0-9A-Z]{8}$/);
    expect(jar.has(`tasuke-mcp-consent-${T.slice(0, 12)}`)).toBe(false);
  });

  it('a query flag alone never makes a plain sign-in an MCP one: a panel login still opens its session', async () => {
    const jar = new Jar();
    const start = await send(jar, '/api/auth/login/dev-oidc');
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const response = await send(jar, `/auth/oidc/callback?${new URLSearchParams({ state, code: 'good', transaction: T, purpose: 'MCP_AUTHORIZATION' }).toString()}`);
    expect(response.headers.get('location')).toBe('/');
    expect(callsTo(`${base}/identity`)).toHaveLength(0);
  });

  it('an abandoned MCP sign-in does not capture the next panel login in the same browser', async () => {
    const jar = authorizingBrowser();
    stubSignIn();
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    const start = await send(jar, '/api/auth/login/dev-oidc');
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const response = await send(jar, `/auth/oidc/callback?${new URLSearchParams({ state, code: 'good' }).toString()}`);
    expect(response.headers.get('location')).toBe('/');
    expect(callsTo(`${base}/identity`)).toHaveLength(0);
  });

  it('refuses a provider the login page does not offer, with the generic error and without asking the API', async () => {
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'evil-idp' });
    expect(response.status).toBe(400);
    expect(callsTo(`${base}/sign-in`)).toHaveLength(0);
  });

  it('a refused start is the generic error', async () => {
    api.stub('POST', `${base}/sign-in`, { status: 400, code: 'MCP_AUTHORIZATION_FAILED' });
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: { code: 'MCP_AUTHORIZATION_FAILED' } });
  });
});

describe('signing in for the authorization through the product-users bridge', () => {
  it('sends the browser to the bridge with a fresh state and the bridge’s panel callback, asking nothing of the API yet', async () => {
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-idp' });
    expect(response.status).toBe(200);
    const location = new URL(((await response.json()) as { location: string }).location);
    expect(`${location.origin}${location.pathname}`).toBe(SSO_URL);
    expect(location.searchParams.get('redirect_uri')).toBe(`${panelOrigin()}/api/auth/callback`);
    expect(location.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(api.calls.filter((call) => call.path.startsWith('/v1/oauth/'))).toHaveLength(0);
  });

  it('binds the bridge’s token to the transaction from the cross-site form POST (which carries no Lax cookie) and opens NO panel session', async () => {
    const jar = authorizingBrowser();
    api.stub('POST', `${base}/bridge-identity`, { status: 200, body: { csrfToken: CSRF } });
    const started = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-idp' });
    const state = new URL(((await started.json()) as { location: string }).location).searchParams.get('state') ?? '';
    const crossSite = jar.without(BINDING_COOKIE);
    const response = await send(crossSite, '/api/auth/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:4010' },
      body: new URLSearchParams({ state, subject_token: 'bridge-token' }),
    });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`/oauth/consent?transaction=${T}`);
    const bind = callTo('POST', `${base}/bridge-identity`);
    expect(bind?.body).toEqual({ token: 'bridge-token' });
    expect(bind?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
    for (const path of OPENED_A_SESSION) expect(callsTo(path)).toHaveLength(0);
    expect(await visible(response)).not.toContain(CSRF);
  });

  it('a plain bridge login is still a panel login', async () => {
    await login();
    expect(callsTo(`${base}/bridge-identity`)).toHaveLength(0);
    expect(callsTo('/v1/auth/sessions')).toHaveLength(1);
  });
});

describe('the decision', () => {
  it('approves with the CSRF token the BFF kept and the binding, and answers only where to send the browser', async () => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/approval`, { status: 200, body: { redirectTo: CLAUDE } });
    const response = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ redirectTo: CLAUDE });
    const call = callTo('POST', `${base}/approval`);
    expect(call?.body).toEqual({ csrfToken: CSRF });
    expect(call?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
  });

  it('forgets the CSRF token once the decision is made', async () => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/approval`, { status: 200, body: { redirectTo: CLAUDE } });
    await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`);
    api.clearCalls();
    const again = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`);
    expect(again.status).toBe(400);
    expect(api.calls).toHaveLength(0);
  });

  it('cancels after signing in with the CSRF token', async () => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/denial`, { status: 200, body: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st' } });
    const response = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/denial`);
    expect(await response.json()).toEqual({ redirectTo: 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st' });
    expect(callTo('POST', `${base}/denial`)?.body).toEqual({ csrfToken: CSRF });
  });

  it('cancels before signing in, when no CSRF token exists yet', async () => {
    api.stub('POST', `${base}/denial`, { status: 200, body: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?error=access_denied&state=st' } });
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/denial`);
    expect(response.status).toBe(200);
    const call = callTo('POST', `${base}/denial`);
    expect(call?.body).toEqual({});
    expect(call?.headers['x-tasuke-mcp-browser']).toBe(BINDING);
  });

  it('an approval before signing in is the generic error, without asking the API', async () => {
    const response = await mutate(authorizingBrowser(), 'POST', `/api/oauth/transactions/${T}/approval`);
    expect(response.status).toBe(400);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['a relative address', '/inbox'],
    ['a script address', 'javascript:alert(1)'],
    ['no address', ''],
  ])('an answer of the API with %s is the generic error, never a place to send the browser', async (_label, redirectTo) => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/approval`, { status: 200, body: { redirectTo } });
    const response = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: { code: 'MCP_AUTHORIZATION_FAILED' } });
  });

  it('a refused approval is the generic error with a reference', async () => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/approval`, { status: 400, code: 'MCP_AUTHORIZATION_FAILED', detail: 'CSRF_MISMATCH' });
    const response = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`);
    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).toContain('"reference"');
    expect(text).not.toContain('CSRF_MISMATCH');
  });

  it.each([
    ['approval', 503],
    ['approval', 429],
    ['denial', 502],
  ] as const)('keeps the CSRF token when the API could not decide the %s (%i), so the person can try again', async (step, status) => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/${step}`, { status, code: status === 429 ? 'RATE_LIMITED' : 'UNKNOWN' });
    expect((await mutate(jar, 'POST', `/api/oauth/transactions/${T}/${step}`)).status).toBe(400);
    api.clearCalls();
    api.stub('POST', `${base}/${step}`, { status: 200, body: { redirectTo: CLAUDE } });
    const again = await mutate(jar, 'POST', `/api/oauth/transactions/${T}/${step}`);
    expect(again.status).toBe(200);
    expect(callTo('POST', `${base}/${step}`)?.body).toEqual({ csrfToken: CSRF });
  });

  it('forgets the CSRF token once the API refused the decision: that transaction is decided', async () => {
    const jar = authorizingBrowser();
    await signInWithOidc(jar);
    api.stub('POST', `${base}/approval`, { status: 400, code: 'MCP_AUTHORIZATION_FAILED' });
    expect((await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`)).status).toBe(400);
    api.clearCalls();
    expect((await mutate(jar, 'POST', `/api/oauth/transactions/${T}/approval`)).status).toBe(400);
    expect(api.calls).toHaveLength(0);
  });

  it('needs the panel’s Origin and the CSRF header like every mutating route', async () => {
    const response = await send(authorizingBrowser(), `/api/oauth/transactions/${T}/denial`, { method: 'POST', headers: { origin: 'https://evil.example' } });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the consent and error pages', () => {
  it.each(['/oauth/consent?transaction=' + T, '/oauth/error?reference=K7Q29FD4'])('%s is served without a panel session, never framed, never cached and with no referrer', async (path) => {
    const page = await navigate(path);
    expect(page.status).toBe(200);
    expect(page.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(page.headers['x-frame-options']).toBe('DENY');
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
  });

  it('the consent BFF routes are never cached either', async () => {
    const response = await send(authorizingBrowser(), `/api/oauth/transactions/${T}`);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
  });
});

describe('the MCP address of the organization (ADR-0103 §9)', () => {
  it('is the panel’s known origin plus /v1/mcp, for «Asistentes de IA» to share', async () => {
    const response = await send(new Jar(), '/api/organization');
    expect(await response.json()).toMatchObject({ mode: 'SINGLE', mcpUrl: `${panelOrigin()}/v1/mcp` });
  });
});

/**
 * ADR-0103 §8: the proxy in front of every deployment sends only `/v1` to the API, so the two discovery documents an MCP client reads at the root reach the
 * panel, which forwards them to the same path of the API and answers what the API answered, untouched. Nothing else under `/.well-known` goes to the API.
 */
describe('the OAuth discovery documents (ADR-0103 §8)', () => {
  const DOCUMENTS = ['/.well-known/oauth-authorization-server', '/.well-known/oauth-protected-resource/v1/mcp'];
  const METADATA = JSON.stringify({ issuer: 'https://desk.example.com', authorization_servers: ['https://desk.example.com'] });
  const stubDocument = (path: string): void =>
    api.stub('GET', path, { status: 200, contentType: 'application/json; charset=utf-8', body: METADATA, headers: { 'cache-control': 'public, max-age=300', etag: 'W/"4f-doc"' } });

  it.each(DOCUMENTS)('%s is the API’s document, with its status, content type, cache headers and body, and the panel’s security headers', async (path) => {
    stubDocument(path);
    const response = await send(new Jar(), path, { headers: { accept: 'application/json' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('etag')).toBe('W/"4f-doc"');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('x-frame-options')).toBe('DENY');
    expect(await response.text()).toBe(METADATA);
    expect(callsTo(path)).toHaveLength(1);
  });

  it('names the visitor’s host and address to the API, and never their cookies or a token, even with a panel session', async () => {
    const path = '/.well-known/oauth-protected-resource/v1/mcp';
    stubDocument(path);
    const jar = await login();
    api.clearCalls();
    expect((await send(jar, path)).status).toBe(200);
    const call = callTo('GET', path);
    expect(call?.headers['x-forwarded-host']).toBe(new URL(panelOrigin()).host);
    expect(call?.headers['x-forwarded-for']).toBe('127.0.0.1'); // no trusted proxy hops here: the socket's address
    expect(call?.headers.cookie).toBeUndefined();
    expect(call?.headers.authorization).toBeUndefined();
    expect(api.calls).toHaveLength(1);
  });

  it('asks the API with the visitor’s If-None-Match, and passes its 304 back with the cache headers and no body', async () => {
    const path = '/.well-known/oauth-protected-resource/v1/mcp';
    api.stub('GET', path, { status: 304, headers: { etag: 'W/"4f-doc"', 'cache-control': 'public, max-age=300' } });
    const response = await send(new Jar(), path, { headers: { 'if-none-match': 'W/"4f-doc"' } });
    expect(response.status).toBe(304);
    expect(response.headers.get('etag')).toBe('W/"4f-doc"');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(await response.text()).toBe('');
    expect(callTo('GET', path)?.headers['if-none-match']).toBe('W/"4f-doc"');
  });

  it('passes a refusal of the API through as it is, with its Retry-After', async () => {
    const path = '/.well-known/oauth-authorization-server';
    api.stub('GET', path, { status: 429, code: 'RATE_LIMITED', headers: { 'retry-after': '7' } });
    const response = await send(new Jar(), path);
    expect(response.status).toBe(429);
    expect(response.headers.get('content-type')).toBe('application/problem+json');
    expect(response.headers.get('retry-after')).toBe('7');
    expect(await response.json()).toMatchObject({ status: 429, code: 'RATE_LIMITED' });
  });

  it('answers 503 API_UNREACHABLE when the API cannot answer, without naming where the API is', async () => {
    const path = '/.well-known/oauth-authorization-server';
    api.stub('GET', path, { status: 200, drop: true });
    const response = await send(new Jar(), path, { headers: { accept: 'application/json' } });
    expect(response.status).toBe(503);
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({ data: { code: 'API_UNREACHABLE' } });
    expect(body).not.toContain(new URL(api.url).host);
  });

  it('answers a HEAD with the API’s headers, asking the API with HEAD', async () => {
    const path = '/.well-known/oauth-authorization-server';
    api.stub('HEAD', path, { status: 200, contentType: 'application/json; charset=utf-8', body: '', headers: { 'cache-control': 'public, max-age=300' } });
    const response = await send(new Jar(), path, { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(callsTo(path).map((call) => call.method)).toEqual(['HEAD']);
  });

  it('is read by a browser that opens it without a panel session, never sent to the login page', async () => {
    const path = '/.well-known/oauth-protected-resource/v1/mcp';
    stubDocument(path);
    const opened = await navigate(path);
    expect(opened.status).toBe(200);
    expect(opened.headers.location).toBeUndefined();
  });

  it.each([
    '/.well-known/openid-configuration',
    '/.well-known/oauth-protected-resource',
    '/.well-known/oauth-protected-resource/v1/mcp/slack',
    '/.well-known/jwks.json',
  ])('never forwards %s', async (path) => {
    api.stub('GET', path, { status: 200, body: { leaked: true } });
    const response = await send(new Jar(), path);
    expect(await response.text()).not.toContain('leaked');
    expect(api.calls).toHaveLength(0);
  });

  it('forwards only reads: any other method is refused without asking the API', async () => {
    const path = '/.well-known/oauth-authorization-server';
    api.stub('POST', path, { status: 200, body: { leaked: true } });
    const response = await send(new Jar(), path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(response.status).toBe(405);
    expect(api.calls).toHaveLength(0);
  });
});
