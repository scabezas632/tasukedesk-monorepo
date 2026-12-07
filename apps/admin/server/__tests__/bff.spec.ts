import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { fetch, setup, url } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeApi } from './support/fake-api';
import { expectRefusedLogin } from './support/refused-login';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The BFF as a browser meets it: the built Nuxt server against a stand-in for the Tasuke Desk API (ADR-0040 contract). The browser itself is exercised
 * by the Playwright flow in test/. State and tokens never reach a browser, so most assertions are about what the BFF sends to the API and sets in cookies.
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
      { name: 'rate-limited', label: 'Braked', kind: 'OIDC' },
    ]),
  }),
});

/** A browser's cookie jar, reduced to what these tests need. */
class Jar {
  private readonly cookies = new Map<string, string>();
  absorb(response: Response): void {
    for (const line of response.headers.getSetCookie()) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      const value = pair.slice(eq + 1);
      if (value === '' || /;\s*max-age=0/i.test(line) || /expires=thu, 01 jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
  has(name: string): boolean {
    return this.cookies.has(name);
  }
  get(name: string): string | undefined {
    return this.cookies.get(name);
  }
  clone(): Jar {
    const copy = new Jar();
    for (const [name, value] of this.cookies) copy.cookies.set(name, value);
    return copy;
  }
}

const panelOrigin = (): string => new URL(url('/')).origin;
const mutatingHeaders = (): Record<string, string> => ({ origin: panelOrigin(), 'x-tasuke-csrf': '1' });

async function send(jar: Jar, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (jar.header() !== '') headers.set('cookie', jar.header());
  const response = await fetch(path, { redirect: 'manual', ...init, headers });
  jar.absorb(response);
  return response;
}

/** Node's fetch drops the `Sec-Fetch-*` headers a browser sends on a navigation, so those requests go through `node:http`. */
function navigate(path: string, cookie = ''): Promise<{ status: number; location: string | undefined; body: string; headers: Record<string, string | string[] | undefined> }> {
  return new Promise((resolve, reject) => {
    const target = new URL(url(path));
    const req = request(
      { host: target.hostname, port: target.port, path: target.pathname + target.search, headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html', ...(cookie === '' ? {} : { cookie }) } },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => resolve({ status: response.statusCode ?? 0, location: response.headers.location, body: Buffer.concat(chunks).toString('utf8'), headers: response.headers }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** Starts a login and returns the state the BFF gave this browser. */
async function startLogin(jar: Jar): Promise<string> {
  const response = await send(jar, '/api/auth/login/dev-idp');
  expect(response.status).toBe(302);
  return new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '';
}

/** What the provider's auto-submitting page does: a cross-site form POST of `state` and `subject_token` to the callback. */
function callback(jar: Jar, fields: Record<string, string>): Promise<Response> {
  return send(jar, '/api/auth/callback', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://127.0.0.1:4010' },
    body: new URLSearchParams(fields),
  });
}

async function login(token = 'good'): Promise<Jar> {
  const jar = new Jar();
  const state = await startLogin(jar);
  const response = await callback(jar, { state, subject_token: token });
  expect(response.status).toBe(303);
  expect(response.headers.get('location')).toBe('/');
  return jar;
}

beforeEach(() => api.reset());

describe('the sign-in buttons from the API (F63)', () => {
  const options = (items: unknown[]) => api.stub('GET', '/v1/auth/sign-in-options', { status: 200, body: { items } });

  it('are the API’s enabled providers, by slug and display name, and no longer the panel’s own list', async () => {
    options([
      { slug: 'entra', displayName: 'Entra ID', kind: 'OIDC' },
      { slug: 'backoffice', displayName: 'Backoffice', kind: 'BRIDGE', ssoUrl: 'https://app.example.com/tasuke/sso' },
    ]);
    const response = await fetch('/api/auth/providers');
    const body = await response.text();
    expect(JSON.parse(body)).toEqual([
      { name: 'entra', label: 'Entra ID' },
      { name: 'backoffice', label: 'Backoffice' },
    ]);
    expect(body).not.toContain('app.example.com');
    expect(api.calls.find((call) => call.path === '/v1/auth/sign-in-options')?.headers.authorization).toBeUndefined();
  });

  it('show none when the organization has none', async () => {
    options([]);
    expect(await (await fetch('/api/auth/providers')).json()).toEqual([]);
  });

  it('fall back to NUXT_AGENT_PROVIDERS when the API cannot answer', async () => {
    api.stub('GET', '/v1/auth/sign-in-options', { status: 503, code: 'UNKNOWN' });
    const listed = (await (await fetch('/api/auth/providers')).json()) as Array<{ name: string }>;
    expect(listed.map((provider) => provider.name)).toEqual(['dev-idp', 'dev-oidc', 'rate-limited']);
  });

  it('fall back to NUXT_AGENT_PROVIDERS within seconds when the API hangs', async () => {
    api.stub('GET', '/v1/auth/sign-in-options', { status: 200, body: { items: [] }, delayMs: 10_000 });
    const started = Date.now();
    const listed = (await (await fetch('/api/auth/providers')).json()) as Array<{ name: string }>;
    expect(listed.map((provider) => provider.name)).toEqual(['dev-idp', 'dev-oidc', 'rate-limited']);
    expect(Date.now() - started).toBeLessThan(6000);
  });

  it('send a bridge’s browser to the ssoUrl the API gives', async () => {
    options([{ slug: 'backoffice', displayName: 'Backoffice', kind: 'BRIDGE', ssoUrl: 'https://app.example.com/tasuke/sso' }]);
    const response = await fetch('/api/auth/login/backoffice', { redirect: 'manual' });
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get('location') ?? '');
    expect(target.origin + target.pathname).toBe('https://app.example.com/tasuke/sso');
    expect(target.searchParams.get('redirect_uri')).toBe(`${panelOrigin()}/api/auth/callback`);
  });

  it('start the code flow for a provider only the API knows', async () => {
    options([{ slug: 'dev-oidc', displayName: 'Dev OIDC', kind: 'GOOGLE_WORKSPACE' }]);
    const response = await fetch('/api/auth/login/dev-oidc', { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toMatchObject({ provider: 'dev-oidc' });
  });

  it('refuse to start a provider of the panel’s list that the API does not offer', async () => {
    options([{ slug: 'entra', displayName: 'Entra ID', kind: 'OIDC' }]);
    expect((await fetch('/api/auth/login/dev-idp', { redirect: 'manual' })).status).toBe(404);
  });
});

describe('the login page data', () => {
  it('lists the providers by name and label, never where they live', async () => {
    const response = await fetch('/api/auth/providers');
    expect(response.status).toBe(200);
    const body = await response.text();
    expect(JSON.parse(body)).toEqual([
      { name: 'dev-idp', label: 'Development' },
      { name: 'dev-oidc', label: 'Dev OIDC' },
      { name: 'rate-limited', label: 'Braked' },
    ]);
    expect(body).not.toContain('4010');
  });
});

/** Starts a code-flow sign-in (ADR-0046 §3) and returns the state of the API's attempt, as the browser carries it to the provider. */
async function startOidc(jar: Jar): Promise<string> {
  const response = await send(jar, '/api/auth/login/dev-oidc');
  expect(response.status).toBe(302);
  return new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '';
}

/** The provider sends the browser back to the panel with a top-level GET. */
const oidcReturn = (jar: Jar, fields: Record<string, string>): Promise<Response> => send(jar, `/auth/oidc/callback?${new URLSearchParams(fields).toString()}`);

describe('signing in through a provider of the code flow (ADR-0046 §3)', () => {
  it('asks the API to open the attempt with the panel callback and no organization, and sends the browser to the URL the API built', async () => {
    const response = await fetch('/api/auth/login/dev-oidc', { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toMatch(/^http:\/\/127\.0\.0\.1:4010\/oidc\/authorize\?.*state=api-state-1/);
    const start = api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations');
    expect(start?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
  });

  it('keeps the state of the attempt in a sealed cookie of the callback only, sent with the provider’s top-level return (SameSite=Lax; Secure; HttpOnly)', async () => {
    const response = await fetch('/api/auth/login/dev-oidc', { redirect: 'manual' });
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('tasuke-oidc=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Path=\/auth\/oidc(;|$)/i);
    expect(cookie).not.toContain('api-state');
  });

  it('opens the panel session with the code the provider returned, as any sign-in does', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    const response = await oidcReturn(jar, { state, code: 'good', iss: 'http://127.0.0.1:4010/oidc' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/sessions')?.body).toEqual({ state, code: 'good' });
    expect((await send(jar, '/api/me')).status).toBe(200);
  });

  it('is reached without a session: the provider’s return is never sent to the login page first', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    const page = await navigate(`/auth/oidc/callback?${new URLSearchParams({ state, code: 'good' }).toString()}`, jar.header());
    expect(page.status).toBe(303);
    expect(page.location).toBe('/');
  });

  it('refuses a return in a browser that did not start the attempt, without asking the API (login CSRF)', async () => {
    const victim = new Jar();
    const state = await startOidc(new Jar());
    const response = await oidcReturn(victim, { state, code: 'good' });
    expect(response.headers.get('location')).toBe('/login?error=LOGIN_STATE_INVALID');
    expect(api.count('/v1/auth/oidc/sessions')).toBe(0);
  });

  it('takes a return once: the state cookie is cleared on first use', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    await oidcReturn(jar, { state, code: 'good' });
    const again = await oidcReturn(jar, { state, code: 'good' });
    expect(again.headers.get('location')).toBe('/login?error=LOGIN_STATE_INVALID');
    expect(api.count('/v1/auth/oidc/sessions')).toBe(1);
  });

  it('asks to start again when the API says the attempt is spent (SIGN_IN_RESTART_REQUIRED)', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    const response = await oidcReturn(jar, { state, code: 'restart' });
    expect(response.headers.get('location')).toBe('/login?error=SIGN_IN_RESTART_REQUIRED');
    expect((await send(jar, '/api/me')).status).toBe(401);
  });

  it('reads a code the provider or the API refused as the generic failure', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    expectRefusedLogin((await oidcReturn(jar, { state, code: 'stolen' })).headers.get('location'), 'dev-oidc');
  });

  it('says the sign-in was cancelled or refused at the provider when it returns an error, without asking the API', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    const response = await oidcReturn(jar, { state, error: 'access_denied' });
    expect(response.headers.get('location')).toBe('/login?error=SIGN_IN_CANCELLED');
    expect(api.count('/v1/auth/oidc/sessions')).toBe(0);
  });

  it('sends the browser back with the wait when the API’s brake refuses the start', async () => {
    const response = await fetch('/api/auth/login/rate-limited', { redirect: 'manual' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/login?error=RATE_LIMITED&retry=7');
    expect(response.headers.getSetCookie().some((line) => line.startsWith('tasuke-oidc='))).toBe(false);
  });
});

describe('starting a login', () => {
  it('redirects to the provider with a fresh state and the callback of the panel', async () => {
    const response = await fetch('/api/auth/login/dev-idp', { redirect: 'manual' });
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get('location') ?? '');
    expect(target.origin + target.pathname).toBe(SSO_URL);
    expect(target.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(target.searchParams.get('redirect_uri')).toBe(`${panelOrigin()}/api/auth/callback`);
  });

  it('gives every login its own state', async () => {
    const states = await Promise.all([startLogin(new Jar()), startLogin(new Jar())]);
    expect(states[0]).not.toBe(states[1]);
  });

  it('keeps the state in a sealed cookie that is sent with the provider’s cross-site POST (SameSite=None; Secure; HttpOnly)', async () => {
    const response = await fetch('/api/auth/login/dev-idp', { redirect: 'manual' });
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('tasuke-login=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=None/i);
    const state = new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '';
    expect(cookie).not.toContain(state); // sealed, not plain
  });

  it('answers 404 for a provider that is not configured', async () => {
    const response = await fetch('/api/auth/login/nope', { redirect: 'manual' });
    expect(response.status).toBe(404);
  });
});

describe('the callback of the identity provider', () => {
  it('opens an API session, seals it in the cookie and redirects into the app', async () => {
    const jar = new Jar();
    const state = await startLogin(jar);
    const response = await callback(jar, { state, subject_token: 'good' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/');
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions')?.body).toEqual({ subjectToken: 'good' });
    const cookie = response.headers.getSetCookie().find((line) => line.startsWith('nuxt-session=')) ?? '';
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toContain('at-1');
    expect(cookie).not.toContain('rt-1');
  });

  it('never lets the browser read a token: the session endpoint shows the agent and nothing else', async () => {
    const jar = await login();
    const body = await (await send(jar, '/api/_auth/session')).text();
    expect(JSON.parse(body)).toMatchObject({ user: { displayName: 'Ada Agent' } });
    expect(body).not.toMatch(/at-\d|rt-\d|accessToken|refreshToken|secure/);
  });

  it('clears the login cookie on first use, so a second callback needs a new login', async () => {
    const jar = new Jar();
    const state = await startLogin(jar);
    expect((await callback(jar, { state, subject_token: 'good' })).headers.get('location')).toBe('/');
    expect(jar.has('tasuke-login')).toBe(false);
    const second = await callback(jar, { state, subject_token: 'good' });
    expect(second.status).toBe(303);
    expect(second.headers.get('location')).toBe('/login?error=LOGIN_STATE_INVALID');
    expect(api.count('/v1/auth/sessions')).toBe(1);
  });

  it.each([
    ['a state that is not the one this browser was given', async (jar: Jar) => callback(jar, { state: 'x'.repeat(43), subject_token: 'good' })],
    ['a body without a token', async (jar: Jar) => callback(jar, { state: await startLogin(jar) })],
    ['a body without a state', async (jar: Jar) => callback(jar, { subject_token: 'good' })],
    ['no login cookie at all', async () => callback(new Jar(), { state: 'x'.repeat(43), subject_token: 'good' })],
  ])('refuses %s without calling the API', async (_label, attempt) => {
    const jar = new Jar();
    await startLogin(jar);
    api.reset();
    const response = await attempt(jar);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/login?error=LOGIN_STATE_INVALID');
    expect(jar.has('nuxt-session')).toBe(false);
    // Starting a login reads the sign-in options; nothing else reaches the API.
    expect(api.calls.filter((call) => call.path !== '/v1/auth/sign-in-options')).toHaveLength(0);
  });

  it.each([
    ['the brake of the API', 'rate-limited', '/login?error=RATE_LIMITED&retry=7'],
    ['an identity provider that is down', 'down', '/login?error=IDENTITY_PROVIDER_UNAVAILABLE'],
    ['an API that drops the connection', 'drop', '/login?error=API_UNREACHABLE'],
  ])('sends the user back to the login page with a code for %s', async (_label, token, location) => {
    const jar = new Jar();
    const state = await startLogin(jar);
    const response = await callback(jar, { state, subject_token: token });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(location);
    expect(jar.has('nuxt-session')).toBe(false);
  });

  it('sends the user back to the login page as a refused sign-in, with a fresh reference, for a token the API does not accept', async () => {
    const jar = new Jar();
    const state = await startLogin(jar);
    const response = await callback(jar, { state, subject_token: 'bad' });
    expect(response.status).toBe(303);
    expectRefusedLogin(response.headers.get('location'));
    expect(jar.has('nuxt-session')).toBe(false);
  });
});

describe('the address of the end user', () => {
  it('forwards the address the BFF saw on the socket, to every call it makes for the user', async () => {
    const jar = await login();
    await send(jar, '/api/me');
    for (const path of ['/v1/auth/sessions', '/v1/me']) {
      const call = api.calls.find((candidate) => candidate.path === path);
      expect(call?.headers['x-forwarded-for']).toMatch(/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/);
    }
  });

  it('does not take the address from a header the client sent, because no proxy is trusted', async () => {
    const jar = await login();
    await send(jar, '/api/me', { headers: { 'x-forwarded-for': '203.0.113.50' } });
    const call = api.calls.find((candidate) => candidate.path === '/v1/me');
    expect(call?.headers['x-forwarded-for']).not.toContain('203.0.113.50');
  });
});

describe('the routes of the BFF', () => {
  it('serves GET /api/me from GET /v1/me with the bearer token of the session', async () => {
    const jar = await login();
    api.clearCalls();
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ kind: 'AGENT', displayName: 'Ada Agent' });
    expect(api.calls.find((call) => call.path === '/v1/me')?.headers.authorization).toBe('Bearer at-1');
  });

  it('refuses an anonymous request with 401', async () => {
    const response = await fetch('/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'AUTHENTICATION_REQUIRED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('sends an anonymous browser navigation to the login page before the app is served, and serves the login page itself', async () => {
    expect(await navigate('/')).toMatchObject({ status: 302, location: '/login' });
    expect(await navigate('/tickets/123')).toMatchObject({ status: 302, location: '/login?returnTo=%2Ftickets%2F123' });
    expect((await navigate('/login')).status).toBe(200);
  });

  // ZAP scan of 2026-12-07: the load balancer adds no header, so the panel sends HSTS on every page itself, next to its other baseline headers.
  it('sends the baseline security headers on every page, HSTS included', async () => {
    const page = await navigate('/login');
    expect(page.headers['strict-transport-security']).toBe('max-age=31536000');
    expect(page.headers['x-content-type-options']).toBe('nosniff');
    expect(page.headers['referrer-policy']).toBe('same-origin');
    expect(page.headers['x-frame-options']).toBe('DENY');
  });

  // Nuxt's renderer answers every page it renders, error pages included, with `x-powered-by: Nuxt`; like the API, the panel never names its framework.
  it.each([
    ['a page', '/login', false, 200],
    ['a redirect to the sign-in', '/inbox', false, 302],
    ['a missing asset', '/_nuxt/nowhere.js', true, 404],
  ])('never names the framework on %s', async (_, path, signedIn, status) => {
    const cookie = signedIn ? (await login()).header() : '';
    const page = await navigate(path, cookie);
    expect(page.status).toBe(status);
    expect(page.headers['x-powered-by']).toBeUndefined();
  });

  it('names the page an anonymous navigation asked for, with its query, so the sign-in lands back there (T18; the browser keeps the fragment itself)', async () => {
    const page = await navigate('/inbox/t-1?product=p-1');
    expect(page.status).toBe(302);
    expect(new URL(page.location ?? '', panelOrigin()).searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1');
  });

  it('sends an anonymous navigation to the plain login page when the page it asked for is not a safe destination (T18)', async () => {
    expect(await navigate(`/inbox?q=${'a'.repeat(2100)}`)).toMatchObject({ status: 302, location: '/login' });
  });

  it('serves the app to a browser with a session', async () => {
    const jar = await login();
    expect((await navigate('/', jar.header())).status).toBe(200);
  });

  // ADR-0012: the panel is a SPA (`ssr: false`). The shell is the same for everybody and carries nothing of the session; the page is rendered in the browser, which is why a refresh of the
  // sealed cookie (a rewritten session) only ever happens in a BFF route's response, never while rendering a page.
  it('serves a shell that is not rendered on the server: no name of the agent, no session payload', async () => {
    const jar = await login();
    const { body } = await navigate('/', jar.header());
    expect(body).toContain('id="__nuxt"');
    expect(body).not.toContain('Ada Agent');
    expect(body).not.toMatch(/Hola, |"user"|at-\d|rt-\d/);
  });

  it('forwards the status and the problem of the API, and its Retry-After', async () => {
    const jar = await login();
    api.failNextMe({ status: 429, code: 'RATE_LIMITED', retryAfter: 3 });
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('3');
    expect(await response.json()).toMatchObject({ data: { code: 'RATE_LIMITED' } });
  });
});

describe('CSRF protection of the mutating routes', () => {
  it('refuses a mutating request without Origin, from another origin, or without the custom header', async () => {
    const jar = await login();
    const refuse = async (headers: Record<string, string>, code: string) => {
      const response = await send(jar, '/api/auth/logout', { method: 'POST', headers });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ data: { code } });
    };
    await refuse({ 'x-tasuke-csrf': '1' }, 'CROSS_ORIGIN_REJECTED');
    await refuse({ origin: 'https://evil.example', 'x-tasuke-csrf': '1' }, 'CROSS_ORIGIN_REJECTED');
    await refuse({ origin: panelOrigin() }, 'CSRF_HEADER_MISSING');
    expect(api.count('/v1/auth/sessions/revocation')).toBe(0);
    expect(jar.has('nuxt-session')).toBe(true);
  });
});

describe('logout', () => {
  it('revokes the API session with the refresh token, clears the cookie and ends access', async () => {
    const jar = await login();
    const response = await send(jar, '/api/auth/logout', { method: 'POST', headers: mutatingHeaders() });
    expect(response.status).toBe(204);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/revocation')?.body).toEqual({ refreshToken: 'rt-1' });
    expect(jar.has('nuxt-session')).toBe(false);
    expect((await send(jar, '/api/me')).status).toBe(401);
  });
});

describe('keeping the access token fresh', () => {
  it('refreshes before the call when the access token is about to expire, and rewrites the sealed session', async () => {
    const jar = await login('short');
    api.clearCalls();
    const before = jar.get('nuxt-session');
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(200);
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/refresh')?.body).toEqual({ refreshToken: 'rt-1' });
    expect(api.calls.find((call) => call.path === '/v1/me')?.headers.authorization).toBe('Bearer at-2');
    expect(jar.get('nuxt-session')).not.toBe(before);
    // The next request carries the new pair, which is good for fifteen minutes: nothing to refresh.
    await send(jar, '/api/me');
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1);
  });

  it('forwards the end user’s address on the refresh as well', async () => {
    const jar = await login('short');
    api.clearCalls();
    await send(jar, '/api/me');
    const refresh = api.calls.find((call) => call.path === '/v1/auth/sessions/refresh');
    expect(refresh?.headers['x-forwarded-for']).toMatch(/^(127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/);
  });

  it('rotates once for concurrent requests of the same session', async () => {
    const jar = await login('short');
    api.clearCalls();
    const responses = await Promise.all(Array.from({ length: 6 }, () => send(jar.clone(), '/api/me')));
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1);
  });

  it('answers a request that still carries the retired pair without presenting the retired token again', async () => {
    const jar = await login('short');
    api.clearCalls();
    const stale = jar.clone();
    await send(jar, '/api/me'); // rotates rt-1 -> rt-2
    const response = await send(stale, '/api/me');
    expect(response.status).toBe(200);
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1);
  });

  it('ends the session (401, cookie cleared) when the API refuses the refresh token', async () => {
    const jar = await login('short');
    api.clearCalls();
    api.rejectRefresh();
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'SESSION_ENDED' } });
    expect(jar.has('nuxt-session')).toBe(false);
  });

  it('refreshes once and repeats the call when the API answers 401 to a token that looked valid', async () => {
    const jar = await login();
    api.clearCalls();
    api.revokeAccessTokens();
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(200);
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1);
    expect(api.calls.filter((call) => call.path === '/v1/me')).toHaveLength(2);
  });
});

// F32: the recovery of a session that the API stopped honoring.
describe('recovering a session the API stopped honoring', () => {
  it('uses the refreshed session for the repeated call: the second call carries the new access token', async () => {
    const jar = await login();
    api.clearCalls();
    api.revokeAccessTokens();
    expect((await send(jar, '/api/me')).status).toBe(200);
    const calls = api.calls.filter((call) => call.path === '/v1/me');
    expect(calls.map((call) => call.headers.authorization)).toEqual(['Bearer at-1', 'Bearer at-2']);
  });

  it('writes the rotated pair into the sealed session when the refresh changed it', async () => {
    const jar = await login();
    const before = jar.get('nuxt-session');
    api.revokeAccessTokens();
    await send(jar, '/api/me');
    expect(jar.get('nuxt-session')).not.toBe(before);
  });

  it('writes nothing to the sealed session when nothing changed: a call with a fresh token does not set the cookie again', async () => {
    const jar = await login();
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie().filter((line) => line.startsWith('nuxt-session='))).toEqual([]);
  });

  it('ends the session when the API still refuses the token after a refresh: 401 SESSION_ENDED, the cookie cleared, and the old cookie is no good either', async () => {
    const jar = await login();
    const stale = jar.clone();
    api.rejectMe();
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'SESSION_ENDED' } });
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.count('/v1/auth/sessions/refresh')).toBe(1); // one forced refresh, not a loop
    expect((await send(stale, '/api/me')).status).toBe(401);
  });
});

// F84: the agent of a suspended organization proved who they are, so they learn why (Q4); the panel session ends.
describe('an organization the API says is suspended', () => {
  it('ends the panel session, revokes the API session and answers the 401 that sends the SPA to the login page with the reason', async () => {
    const jar = await login();
    api.clearCalls();
    api.failNextMe({ status: 403, code: 'TENANT_SUSPENDED' });
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'TENANT_SUSPENDED' } });
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/revocation')?.body).toEqual({ refreshToken: 'rt-1' });
    expect(api.count('/v1/auth/sessions/refresh')).toBe(0); // not a token problem: nothing to refresh
  });

  it('still ends the panel session when the revocation fails (best effort)', async () => {
    const jar = await login();
    api.failRevocation();
    api.failNextMe({ status: 403, code: 'TENANT_SUSPENDED' });
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'TENANT_SUSPENDED' } });
    expect(jar.has('nuxt-session')).toBe(false);
  });

  it('forwards any other 403 as it is and keeps the session', async () => {
    const jar = await login();
    api.failNextMe({ status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await send(jar, '/api/me');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
    expect(jar.has('nuxt-session')).toBe(true);
    expect(api.count('/v1/auth/sessions/revocation')).toBe(0);
  });

  it('sends a sign-in whose agent belongs to a suspended organization back to the login page with the reason, ending the session it opened', async () => {
    const jar = new Jar();
    const state = await startLogin(jar);
    api.failNextMe({ status: 403, code: 'TENANT_SUSPENDED' });
    const response = await callback(jar, { state, subject_token: 'good' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/login?error=TENANT_SUSPENDED');
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/revocation')?.body).toEqual({ refreshToken: 'rt-1' });
  });
});

// F35: a login that fails after the API session was opened must not leave that session alive.
describe('a login that fails after the API opened a session', () => {
  const failedLogin = async (): Promise<{ jar: Jar; response: Response }> => {
    const jar = new Jar();
    const state = await startLogin(jar);
    const response = await callback(jar, { state, subject_token: 'good' });
    return { jar, response };
  };

  it('revokes the session it just opened when reading who the agent is fails, and sends the user back to login', async () => {
    api.failNextMe({ status: 503, code: 'UNKNOWN' });
    const { jar, response } = await failedLogin();
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/login?error=UNKNOWN');
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/revocation')?.body).toEqual({ refreshToken: 'rt-1' });
  });

  it('revokes it when the caller is not an agent', async () => {
    api.answerMeAsCustomer();
    const { jar, response } = await failedLogin();
    expectRefusedLogin(response.headers.get('location'));
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions/revocation')?.body).toEqual({ refreshToken: 'rt-1' });
  });

  it('still sends the user back with the reason when the revocation fails too (best effort)', async () => {
    api.failNextMe({ status: 429, code: 'RATE_LIMITED', retryAfter: 4 });
    api.failRevocation();
    const { response } = await failedLogin();
    expect(response.headers.get('location')).toBe('/login?error=RATE_LIMITED&retry=4');
    expect(api.count('/v1/auth/sessions/revocation')).toBe(1);
  });

  it('opens nothing to revoke when the API refuses the token', async () => {
    const jar = new Jar();
    const state = await startLogin(jar);
    await callback(jar, { state, subject_token: 'bad' });
    expect(api.count('/v1/auth/sessions/revocation')).toBe(0);
  });
});

describe('logging out when the API cannot revoke', () => {
  it('still clears the cookie and answers 204: the session ends here, and the API ends its own by its limits', async () => {
    const jar = await login();
    api.failRevocation();
    const response = await send(jar, '/api/auth/logout', { method: 'POST', headers: mutatingHeaders() });
    expect(response.status).toBe(204);
    expect(jar.has('nuxt-session')).toBe(false);
    expect(api.count('/v1/auth/sessions/revocation')).toBe(1);
    expect((await send(jar, '/api/me')).status).toBe(401);
  });
});

// F34: the gate is THE check of /api/**; no route needs to remember to ask.
describe('the gate in front of /api', () => {
  it.each([
    ['GET', '/api/me'],
    ['GET', '/api/something-that-does-not-exist'],
    ['GET', '/api/auth/login'],
    ['POST', '/api/auth/logout'],
    ['POST', '/api/something-that-does-not-exist'],
  ])('answers 401 to an anonymous %s %s, with no call to the API', async (method, path) => {
    const response = await send(new Jar(), path, { method, headers: method === 'POST' ? mutatingHeaders() : {} });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ data: { code: 'AUTHENTICATION_REQUIRED' } });
    expect(api.calls).toHaveLength(0);
  });
});

describe('starting a sign-in from an agent invitation (ADR-0069 §6)', () => {
  const VALUE = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';
  const start = (body: unknown) => send(new Jar(), '/api/invitation', { method: 'POST', headers: { ...mutatingHeaders(), 'content-type': 'application/json' }, body: JSON.stringify(body) });

  it('asks the API to open the attempt with the invitation and the panel callback, keeps the state in the sealed cookie and answers where to send the browser', async () => {
    const response = await start({ invitation: VALUE, provider: 'dev-oidc' });
    expect(response.status).toBe(200);
    const { location } = (await response.json()) as { location: string };
    expect(new URL(location).searchParams.get('state')).toBe('api-state-1');
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback`, invitation: VALUE });
    expect(response.headers.getSetCookie().some((line) => line.startsWith('tasuke-oidc='))).toBe(true);
  });

  it('says the link is not valid when the API refuses the start, never with a 401 (which the SPA reads as an ended session)', async () => {
    api.stub('GET', '/v1/auth/sign-in-options', { status: 200, body: { items: [{ slug: 'other-oidc', displayName: 'Other', kind: 'OIDC' }] } });
    const response = await start({ invitation: VALUE, provider: 'other-oidc' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: { code: 'INVITATION_INVALID' } });
  });

  it('passes the brake of the API on with its Retry-After', async () => {
    const response = await start({ invitation: VALUE, provider: 'rate-limited' });
    expect([response.status, response.headers.get('retry-after')]).toEqual([429, '7']);
    expect(await response.json()).toMatchObject({ data: { code: 'RATE_LIMITED' } });
  });

  it.each([
    ['a bridge', { invitation: VALUE, provider: 'dev-idp' }, 404],
    ['an unknown provider', { invitation: VALUE, provider: 'nope' }, 404],
    ['no invitation', { provider: 'dev-oidc' }, 422],
    ['a value too short to be one', { invitation: 'short', provider: 'dev-oidc' }, 422],
    ['a value outside base64url', { invitation: `${VALUE}+/=`, provider: 'dev-oidc' }, 422],
    ['a field it does not know', { invitation: VALUE, provider: 'dev-oidc', setupCode: 'x' }, 422],
  ])('refuses %s without asking the API', async (_, body, status) => {
    expect((await start(body)).status).toBe(status);
    expect(api.count('/v1/auth/oidc/authorizations')).toBe(0);
  });

  it('never repeats the value in a refusal', async () => {
    const response = await start({ invitation: VALUE, provider: 'nope' });
    expect(await response.text()).not.toContain(VALUE);
  });

  it('serves the invitation page to an anonymous browser instead of sending it to /login', async () => {
    expect(await navigate('/invitation?provider=dev-oidc')).toMatchObject({ status: 200, location: undefined });
  });
});

describe('returning to the requested page after signing in (T18)', () => {
  const DESTINATION = '/inbox/t-1?product=p-1#escalations';
  const startTo = (jar: Jar, provider: string, returnTo: string): Promise<Response> =>
    send(jar, `/api/auth/login/${provider}?${new URLSearchParams({ returnTo }).toString()}`);
  const stateOf = (response: Response): string => new URL(response.headers.get('location') ?? '').searchParams.get('state') ?? '';

  it('lands a bridge sign-in on the page it was asked for, with its query and fragment', async () => {
    const jar = new Jar();
    const state = stateOf(await startTo(jar, 'dev-idp', DESTINATION));
    const response = await callback(jar, { state, subject_token: 'good' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(DESTINATION);
    expect((await send(jar, '/api/me')).status).toBe(200);
  });

  it('lands a code-flow sign-in on the page it was asked for', async () => {
    const jar = new Jar();
    const state = stateOf(await startTo(jar, 'dev-oidc', DESTINATION));
    const response = await oidcReturn(jar, { state, code: 'good' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(DESTINATION);
  });

  it('keeps the destination sealed with the state, never in plain sight nor at the provider', async () => {
    for (const provider of ['dev-idp', 'dev-oidc']) {
      const response = await startTo(new Jar(), provider, DESTINATION);
      expect(response.headers.get('location')).not.toContain('escalations');
      const cookie = response.headers.getSetCookie().find((line) => /^tasuke-(login|oidc)=/.test(line)) ?? '';
      expect(cookie).not.toBe('');
      expect(cookie).not.toMatch(/inbox|escalations|product/);
    }
  });

  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', '/%2F%2Fevil.com', 'javascript:alert(1)', '/login', '/api/me', '/auth/oidc/callback', `/inbox?q=${'a'.repeat(2100)}`])(
    'lands on the root when the destination is %s',
    async (returnTo) => {
      const jar = new Jar();
      const state = stateOf(await startTo(jar, 'dev-idp', returnTo));
      const response = await callback(jar, { state, subject_token: 'good' });
      expect(response.headers.get('location')).toBe('/');
    },
  );

  it('never takes the destination from the provider’s return', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    const response = await oidcReturn(jar, { state, code: 'good', returnTo: '/inbox' });
    expect(response.headers.get('location')).toBe('/');
  });

  it('keeps the destination on the login page when the sign-in fails, so the next attempt still returns there', async () => {
    const jar = new Jar();
    const state = stateOf(await startTo(jar, 'dev-idp', DESTINATION));
    const response = await callback(jar, { state, subject_token: 'bad' });
    const location = new URL(response.headers.get('location') ?? '', panelOrigin());
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('error')).toBe('AUTHENTICATION_FAILED');
    expect(location.searchParams.get('returnTo')).toBe(DESTINATION);
  });

  it('keeps the destination on the login page when the start fails', async () => {
    const response = await startTo(new Jar(), 'rate-limited', DESTINATION);
    const location = new URL(response.headers.get('location') ?? '', panelOrigin());
    expect(location.searchParams.get('error')).toBe('RATE_LIMITED');
    expect(location.searchParams.get('returnTo')).toBe(DESTINATION);
  });
});

// ADR-0108 §1: the page every link of a ticket to another site opens is a page of the panel like any other, never a public one, so nobody can lend Tasuke's domain to a link
// in a phishing e-mail. Its address carries the destination, personal data: never cached, never sent on as a referrer, never indexed.
describe('the redirect page of the links of a ticket (ADR-0108 §1)', () => {
  const PAGE = `/redirect?url=${encodeURIComponent('https://example.com/factura?id=42')}`;

  it('sends an anonymous visit to the sign-in, naming the page so the sign-in comes back to it', async () => {
    const page = await navigate(PAGE);
    expect(page.status).toBe(302);
    const location = new URL(page.location ?? '', panelOrigin());
    expect([location.pathname, location.searchParams.get('returnTo')]).toEqual(['/login', PAGE]);
    const jar = new Jar();
    const start = await send(jar, `/api/auth/login/dev-idp?${new URLSearchParams({ returnTo: PAGE }).toString()}`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    expect((await callback(jar, { state, subject_token: 'good' })).headers.get('location')).toBe(PAGE);
  });

  it('is served to an agent with a session, never cached, with no referrer and out of search engines', async () => {
    const jar = await login();
    const page = await navigate(PAGE, jar.header());
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect(page.headers['x-robots-tag']).toBe('noindex');
    expect(page.headers['x-frame-options']).toBe('DENY');
  });
});

// T4 (proposal 3, option A): every refused sign-in keeps one code and one text, plus an opaque reference the BFF drew and logged, and «Probar con otra cuenta» for a provider of the code flow.
describe('a refused sign-in (AUTHENTICATION_FAILED)', () => {
  const landing = (response: Response): URL => new URL(response.headers.get('location') ?? '', 'http://panel.test');
  const REFUSED_TOKEN = 'bad';
  /** A refusal of the bridge for the same token every time, in a fresh browser; answers the reference with the state the browser submitted. */
  const refusal = async (): Promise<{ readonly reference: string; readonly state: string }> => {
    const jar = new Jar();
    const state = await startLogin(jar);
    return { reference: expectRefusedLogin((await callback(jar, { state, subject_token: REFUSED_TOKEN })).headers.get('location')), state };
  };

  /*
   * What the boundary can prove about where a reference comes from: from outside, the BFF is a black box fed the state and the token, so «derives from nothing it was sent»
   * cannot be observed directly. Two properties can: each reference holds neither input (nor sits inside one), and identical inputs give different references, which no
   * function of those inputs could do. That it takes no input at all is proven where it can be, by the generator's own unit test (`server/utils/__tests__/login-reference.spec.ts`).
   */
  it('carries a fresh reference that holds neither the state nor the token, and differs across refusals of the same token (the random source is real)', async () => {
    const refusals = [await refusal(), await refusal(), await refusal()];
    for (const { reference, state } of refusals) {
      for (const input of [state, REFUSED_TOKEN]) {
        expect(reference.toLowerCase(), 'the reference does not carry an input').not.toContain(input.toLowerCase());
        expect(input.toLowerCase(), 'the reference is not cut from an input').not.toContain(reference.toLowerCase());
      }
    }
    expect(new Set(refusals.map(({ reference }) => reference)).size).toBe(3);
  });

  it('keeps the page the agent was going to, with the reference', async () => {
    const jar = new Jar();
    const start = await send(jar, `/api/auth/login/dev-idp?${new URLSearchParams({ returnTo: '/inbox?product=p-1' }).toString()}`);
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state') ?? '';
    const failed = landing(await callback(jar, { state, subject_token: 'bad' }));
    expect([failed.searchParams.get('error'), failed.searchParams.get('returnTo')]).toEqual(['AUTHENTICATION_FAILED', '/inbox?product=p-1']);
    expect(failed.searchParams.has('reference')).toBe(true);
  });

  it('names the provider of the code flow it failed with, so the page can offer its account chooser; a bridge is not named', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    expectRefusedLogin((await oidcReturn(jar, { state, code: 'stolen' })).headers.get('location'), 'dev-oidc');
    const bridge = new Jar();
    expectRefusedLogin((await callback(bridge, { state: await startLogin(bridge), subject_token: 'bad' })).headers.get('location'));
  });

  it('gives a refused start a reference and names no provider: no account was asked for yet', async () => {
    api.stub('GET', '/v1/auth/sign-in-options', { status: 200, body: { items: [{ slug: 'entra', displayName: 'Entra ID', kind: 'OIDC' }] } });
    const response = await fetch('/api/auth/login/entra?account=choose', { redirect: 'manual' });
    expect(response.status).toBe(303);
    expectRefusedLogin(response.headers.get('location'));
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toMatchObject({ provider: 'entra', selectAccount: true });
    expect(response.headers.getSetCookie().some((line) => line.startsWith('tasuke-oidc='))).toBe(false);
  });

  it('gives no reference, and names no provider, to a failure that says its own reason', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    expect((await oidcReturn(jar, { state, code: 'restart' })).headers.get('location')).toBe('/login?error=SIGN_IN_RESTART_REQUIRED');
  });
});

describe('«Probar con otra cuenta»: the start that asks for the account chooser (T4)', () => {
  const startBody = (): unknown => api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body;

  it('asks the API for the chooser only for the fixed `account=choose` of a code-flow start', async () => {
    const response = await fetch('/api/auth/login/dev-oidc?account=choose', { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(startBody()).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback`, selectAccount: true });
  });

  it.each(['select_account', 'login', 'none', 'CHOOSE', '', 'choose&prompt=login'])('ignores any other value of the parameter (%s): a plain start', async (value) => {
    await fetch(`/api/auth/login/dev-oidc?${new URLSearchParams({ account: value }).toString()}`, { redirect: 'manual' });
    expect(startBody()).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
  });

  it('ignores a repeated parameter and one named prompt: nothing a link writes reaches the provider as a prompt', async () => {
    await fetch('/api/auth/login/dev-oidc?account=choose&account=choose', { redirect: 'manual' });
    expect(startBody()).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
    api.reset();
    await fetch('/api/auth/login/dev-oidc?prompt=login&selectAccount=true', { redirect: 'manual' });
    expect(startBody()).toEqual({ provider: 'dev-oidc', redirectUri: `${panelOrigin()}/auth/oidc/callback` });
  });

  it('starts a bridge as always: it has no chooser to ask for, and its address gets no prompt', async () => {
    const response = await fetch('/api/auth/login/dev-idp?account=choose', { redirect: 'manual' });
    expect(response.status).toBe(302);
    const target = new URL(response.headers.get('location') ?? '');
    expect(target.origin + target.pathname).toBe(SSO_URL);
    expect([...target.searchParams.keys()].sort()).toEqual(['redirect_uri', 'state']);
  });
});

describe('an invitation whose account is already another agent\'s (T4, proposal 5)', () => {
  const VALUE = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5';
  async function startInvitation(jar: Jar): Promise<string> {
    const response = await send(jar, '/api/invitation', { method: 'POST', headers: { ...mutatingHeaders(), 'content-type': 'application/json' }, body: JSON.stringify({ invitation: VALUE, provider: 'dev-oidc' }) });
    expect(response.status).toBe(200);
    const { location } = (await response.json()) as { location: string };
    return new URL(location).searchParams.get('state') ?? '';
  }

  it('sends the person back to the invitation page of that provider, with the reason, and keeps nothing of the invitation', async () => {
    const jar = new Jar();
    const state = await startInvitation(jar);
    const response = await oidcReturn(jar, { state, code: 'linked' });
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe('/invitation?provider=dev-oidc&error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
    expect(response.headers.get('location')).not.toContain(VALUE);
    expect(jar.has('nuxt-session')).toBe(false);
  });

  it('keeps today\'s path for a sign-in that was not an invitation', async () => {
    const jar = new Jar();
    const state = await startOidc(jar);
    expect((await oidcReturn(jar, { state, code: 'linked' })).headers.get('location')).toBe('/login?error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
  });

  it('forgets an abandoned invitation once a plain sign-in starts in the same browser', async () => {
    const jar = new Jar();
    await startInvitation(jar);
    const state = await startOidc(jar);
    expect((await oidcReturn(jar, { state, code: 'linked' })).headers.get('location')).toBe('/login?error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
  });

  it('sends any other failure of an invitation to the login page, as before', async () => {
    const jar = new Jar();
    const state = await startInvitation(jar);
    expect((await oidcReturn(jar, { state, code: 'restart' })).headers.get('location')).toBe('/login?error=SIGN_IN_RESTART_REQUIRED');
  });
});
