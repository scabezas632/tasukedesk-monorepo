import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { setup, url } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeApi } from './support/fake-api';
import { expectRefusedLogin } from './support/refused-login';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * S9, a hosted panel (`NUXT_PANEL_BASE_URL`): the built Nuxt server against a stand-in for the API, asked with the `Host` header a browser sends to each subdomain. Its own file:
 * the environment of a built server is fixed per file. `acme` is an organization the API knows; `down` stands for an API that cannot answer; any other slug is unknown to it
 * (reserved and suspended ones look the same from here: the API answers them all 404). The lookup is cached per process, so each test uses its own slugs.
 */
const api = await startFakeApi();
afterAll(() => api.close());

const BASE = 'https://desk.test';
await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({ NUXT_TASUKE_API_URL: api.url, NUXT_PANEL_BASE_URL: BASE }),
});

interface Answer {
  readonly status: number;
  readonly headers: Record<string, string | string[] | undefined>;
  readonly body: string;
}

/** A request as a browser sends it to `host` (the server listens on 127.0.0.1; only the `Host` header says which organization). */
function hit(host: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  return new Promise((resolve, reject) => {
    const target = new URL(url(path));
    const req = request({ host: target.hostname, port: target.port, path: target.pathname + target.search, method: init.method ?? 'GET', headers: { host, ...init.headers } }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk: Buffer) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode ?? 0, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(init.body);
  });
}
const page = { accept: 'text/html', 'sec-fetch-mode': 'navigate' };

/** The cookies a browser keeps for one host (cookies are per host: a subdomain never sees another's). */
class Jar {
  private readonly cookies = new Map<string, string>();
  absorb(answer: Answer): void {
    const lines = answer.headers['set-cookie'] ?? [];
    for (const line of Array.isArray(lines) ? lines : [lines]) {
      const [pair = ''] = line.split(';');
      const eq = pair.indexOf('=');
      const value = pair.slice(eq + 1);
      if (value === '' || /;\s*max-age=0/i.test(line)) this.cookies.delete(pair.slice(0, eq));
      else this.cookies.set(pair.slice(0, eq), value);
    }
  }
  header(): Record<string, string> {
    return this.cookies.size === 0 ? {} : { cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ') };
  }
}
async function browse(jar: Jar, host: string, path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Answer> {
  const answer = await hit(host, path, { ...init, headers: { ...jar.header(), ...init.headers } });
  jar.absorb(answer);
  return answer;
}
const SSO_URL = 'https://sso.acme.example/tasuke/sso';
const signInOptions = (slug: string): void =>
  api.stub('GET', `/v1/auth/sign-in-options?tenant=${slug}`, {
    status: 200,
    body: { items: [{ slug: 'backoffice', displayName: 'Backoffice', kind: 'BRIDGE', ssoUrl: SSO_URL }, { slug: 'dev-oidc', displayName: 'Dev OIDC', kind: 'OIDC' }] },
  });
const json = (answer: Answer): unknown => JSON.parse(answer.body) as unknown;
const lookups = (slug: string): number => api.count(`/v1/tenants/by-slug/${slug}`);

beforeEach(() => {
  api.reset();
  api.stub('GET', '/v1/tenants/by-slug/acme', { status: 200, body: { slug: 'acme', name: 'Acme Corp' } });
  api.stub('GET', '/v1/tenants/by-slug/down', { status: 503, code: 'UNKNOWN' });
  signInOptions('acme');
  api.stub('GET', '/v1/tenants/by-slug/globex9', { status: 200, body: { slug: 'globex9', name: 'Globex' } });
  signInOptions('globex9');
});

describe('the organization of a subdomain (S9)', () => {
  it('serves an organization the API knows, and tells the SPA its slug and name', async () => {
    expect(json(await hit('acme.desk.test', '/api/organization'))).toEqual({ mode: 'HOSTED', kind: 'ORGANIZATION', slug: 'acme', name: 'Acme Corp', oidcCallbackUrl: 'https://acme.desk.test/auth/oidc/callback', mcpUrl: 'https://acme.desk.test/v1/mcp' });
    const login = await hit('acme.desk.test', '/login', { headers: page });
    expect(login.status).toBe(200);
    expect(login.body).toContain('<div id="__nuxt"');
  });

  it('asks the API once a minute per organization, not on every request', async () => {
    api.stub('GET', '/v1/tenants/by-slug/initech', { status: 200, body: { slug: 'initech', name: 'Initech' } });
    for (let i = 0; i < 3; i++) await hit('initech.desk.test', '/api/organization');
    expect(lookups('initech')).toBe(1);
  });

  it('answers an unknown organization with the same 404 everywhere, and never asks the API to sign anybody in', async () => {
    const slug = 'globex';
    const shell = await hit(`${slug}.desk.test`, '/login', { headers: page });
    expect(shell.status).toBe(404);
    expect(shell.body).toContain('<div id="__nuxt"'); // the SPA says why, with a link to the form
    const organization = await hit(`${slug}.desk.test`, '/api/organization');
    expect(organization.status).toBe(404);
    expect(json(organization)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND', baseUrl: BASE } });
    for (const path of ['/api/auth/providers', '/api/auth/login/dev-idp']) {
      const answer = await hit(`${slug}.desk.test`, path);
      expect(answer.status).toBe(404);
      expect(json(answer)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND' } });
    }
    expect((await hit(`${slug}.desk.test`, '/auth/oidc/callback?state=s&code=c', { headers: page })).status).toBe(404); // a navigation: Nitro's error page
    expect(api.calls.filter((call) => call.path.startsWith('/v1/auth/'))).toEqual([]);
  });

  it('fails closed with a 503 when the API cannot say whether the organization exists, and asks again next time', async () => {
    const shell = await hit('down.desk.test', '/', { headers: page });
    expect(shell.status).toBe(503);
    expect(json(await hit('down.desk.test', '/api/organization'))).toMatchObject({ data: { code: 'ORGANIZATION_UNAVAILABLE' } });
    expect((await hit('down.desk.test', '/api/auth/providers')).status).toBe(503);
    expect(lookups('down')).toBe(3);
  });

  it.each([
    ['another domain', 'acme.example.org'],
    ['two labels under the base', 'a.acme.desk.test'],
    ['another port', 'acme.desk.test:8443'],
    ['a label that is no slug', 'ac_me.desk.test'],
  ])('answers %s with the 404 page without asking the API', async (_, host) => {
    expect((await hit(host, '/login', { headers: page })).status).toBe(404);
    expect((await hit(host, '/api/me')).status).toBe(404);
    expect(api.calls).toEqual([]);
  });

  it('reads the Host header only, never X-Forwarded-Host', async () => {
    const answer = await hit('globex2.desk.test', '/api/organization', { headers: { 'x-forwarded-host': 'acme.desk.test' } });
    expect(answer.status).toBe(404);
    expect(lookups('acme')).toBe(0);
  });

  it('serves the static files of the shell on any host, with their own status', async () => {
    const shell = await hit('globex3.desk.test', '/login', { headers: page });
    const asset = /src="(\/_nuxt\/[^"]+\.js)"/.exec(shell.body)?.[1];
    expect(asset).toBeDefined();
    expect((await hit('globex3.desk.test', asset ?? '')).status).toBe(200);
  });
});

describe('the base domain (S9, Q16)', () => {
  it('tells the SPA it is the base domain and where it is, for the form that sends a person to their organization', async () => {
    expect(json(await hit('desk.test', '/api/organization'))).toEqual({ mode: 'HOSTED', kind: 'BASE', baseUrl: BASE });
    const root = await hit('desk.test', '/', { headers: page });
    expect(root.status).toBe(200); // the form, not a redirect to a login nobody can use here
    expect(root.headers.location).toBeUndefined();
  });

  it('serves no sign-in and no workspace: every other BFF route is a 404, without asking the API', async () => {
    for (const [method, path] of [['GET', '/api/auth/providers'], ['GET', '/api/auth/login/dev-idp'], ['GET', '/api/me'], ['POST', '/api/auth/callback']] as const) {
      const answer = await hit('desk.test', path, { method });
      expect(answer.status).toBe(404);
      expect(json(answer)).toMatchObject({ data: { code: 'ORGANIZATION_NOT_FOUND' } });
    }
    expect(api.calls).toEqual([]);
  });
});

describe('signing in on an organization\u2019s subdomain (S9)', () => {
  it('asks the API for the sign-in options of this organization only', async () => {
    expect(json(await hit('acme.desk.test', '/api/auth/providers'))).toEqual([
      { name: 'backoffice', label: 'Backoffice' },
      { name: 'dev-oidc', label: 'Dev OIDC' },
    ]);
    expect(api.calls.filter((call) => call.path.startsWith('/v1/auth/sign-in-options')).map((call) => call.path)).toEqual(['/v1/auth/sign-in-options?tenant=acme']);
  });

  it('sends a bridge back to this organization\u2019s callback, and opens the session in this organization', async () => {
    const jar = new Jar();
    const start = await browse(jar, 'acme.desk.test', '/api/auth/login/backoffice');
    expect(start.status).toBe(302);
    const to = new URL(String(start.headers.location));
    expect(`${to.origin}${to.pathname}`).toBe(SSO_URL);
    expect(to.searchParams.get('redirect_uri')).toBe('https://acme.desk.test/api/auth/callback');
    const state = to.searchParams.get('state') ?? '';
    await browse(jar, 'acme.desk.test', '/api/auth/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://sso.acme.example' },
      body: new URLSearchParams({ state, subject_token: 'good' }).toString(),
    });
    expect(api.calls.find((call) => call.path === '/v1/auth/sessions')?.body).toEqual({ subjectToken: 'good', tenant: 'acme' });
  });

  it('starts a code flow in this organization, with this organization\u2019s return address', async () => {
    const start = await browse(new Jar(), 'acme.desk.test', '/api/auth/login/dev-oidc');
    expect(start.status).toBe(302);
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toEqual({ provider: 'dev-oidc', redirectUri: 'https://acme.desk.test/auth/oidc/callback', tenant: 'acme' });
  });

  it('tells the identity providers page the return address of this organization (from the server, not the browser)', async () => {
    expect(json(await hit('acme.desk.test', '/api/organization'))).toMatchObject({ oidcCallbackUrl: 'https://acme.desk.test/auth/oidc/callback' });
  });

  it('accepts a change only from this organization\u2019s own origin', async () => {
    const send = (origin: string): Promise<Answer> => hit('acme.desk.test', '/api/auth/logout', { method: 'POST', headers: { origin, 'x-tasuke-csrf': '1' } });
    expect(json(await send('https://globex.desk.test'))).toMatchObject({ data: { code: 'CROSS_ORIGIN_REJECTED' } });
    expect(json(await send('https://desk.test'))).toMatchObject({ data: { code: 'CROSS_ORIGIN_REJECTED' } });
    expect((await send('https://acme.desk.test')).status).not.toBe(403);
  });
});

describe('a session bound to its organization (S9)', () => {
  const ACME_TENANT = { id: '00000000-0000-7000-a000-0000000000d1', slug: 'acme', name: 'Acme Corp' };
  /** A bridge sign-in on `host`, through to the redirect the BFF answers. */
  async function signIn(jar: Jar, host: string): Promise<Answer> {
    const start = await browse(jar, host, '/api/auth/login/backoffice');
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    return browse(jar, host, '/api/auth/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://sso.acme.example' },
      body: new URLSearchParams({ state, subject_token: 'good' }).toString(),
    });
  }
  const cookieLines = (answer: Answer): string[] => {
    const lines = answer.headers['set-cookie'] ?? [];
    return Array.isArray(lines) ? lines : [lines];
  };

  it('opens on the subdomain of the agent\u2019s own organization, in __Host- cookies', async () => {
    api.setMe({ tenant: ACME_TENANT });
    const jar = new Jar();
    const start = await browse(jar, 'acme.desk.test', '/api/auth/login/backoffice');
    expect(cookieLines(start).find((line) => line.startsWith('__Host-tasuke-login='))).toMatch(/Path=\/;.*Secure/i);
    const state = new URL(String(start.headers.location)).searchParams.get('state') ?? '';
    const done = await browse(jar, 'acme.desk.test', '/api/auth/callback', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'https://sso.acme.example' },
      body: new URLSearchParams({ state, subject_token: 'good' }).toString(),
    });
    expect(done.headers.location).toBe('/');
    const session = cookieLines(done).find((line) => line.startsWith('__Host-nuxt-session='));
    expect(session).toMatch(/Path=\/;/i);
    expect(session).toMatch(/Secure/i);
    expect(session).not.toMatch(/Domain=/i);
    expect(cookieLines(done).some((line) => /^nuxt-session=/.test(line))).toBe(false);
    expect((await browse(jar, 'acme.desk.test', '/api/me')).status).toBe(200);
  });

  // ADR-0079 §1: the Zendesk import belongs to the organization, not to the installation: a hosted panel serves it (no refuseOnHostedPanel).
  it('serves the Zendesk import of the organization on its subdomain', async () => {
    api.setMe({ tenant: ACME_TENANT });
    api.stub('GET', '/v1/imports/zendesk/runs/current', { status: 200, body: { run: null } });
    const jar = new Jar();
    await signIn(jar, 'acme.desk.test');

    const answer = await browse(jar, 'acme.desk.test', '/api/imports/zendesk/runs/current');

    expect(answer.status).toBe(200);
    expect(json(answer)).toEqual({ run: null });
  });

  it('refuses a sign-in whose agent belongs to another organization, and ends the API session it opened', async () => {
    api.setMe({ tenant: { ...ACME_TENANT, slug: 'globex' } });
    const jar = new Jar();
    const done = await signIn(jar, 'acme.desk.test');
    expectRefusedLogin(String(done.headers.location)); // T4: a bridge offers no account chooser
    expect(api.count('/v1/auth/sessions/revocation')).toBe(1);
    expect((await browse(jar, 'acme.desk.test', '/api/me')).status).toBe(401);
  });

  it('refuses a sign-in when the API names no organization for the agent', async () => {
    const done = await signIn(new Jar(), 'acme.desk.test'); // the stand-in's /v1/me without tenant
    expectRefusedLogin(String(done.headers.location)); // T4: a bridge offers no account chooser
    expect(api.count('/v1/auth/sessions/revocation')).toBe(1);
  });

  // F83c: the cookies of before the __Host- names (an https panel upgraded to S9) are expired, and the API session of an old session cookie that still unseals is ended.
  it('expires the cookies of before the __Host- names, ending the API session the old session cookie held', async () => {
    api.setMe({ tenant: ACME_TENANT });
    const jar = new Jar();
    await signIn(jar, 'acme.desk.test');
    const sealed = /__Host-nuxt-session=([^;]+)/.exec(jar.header().cookie ?? '')?.[1] ?? '';
    expect(sealed).not.toBe('');
    api.clearCalls();
    const answer = await hit('acme.desk.test', '/api/organization', { headers: { cookie: `nuxt-session=${sealed}; tasuke-login=old; tasuke-oidc=old` } });
    expect(answer.status).toBe(200);
    const lines = cookieLines(answer);
    for (const [name, path] of [['nuxt-session', '/'], ['tasuke-login', '/api/auth'], ['tasuke-oidc', '/auth/oidc']] as const) {
      const line = lines.find((candidate) => candidate.startsWith(`${name}=;`));
      expect(line, name).toMatch(/Max-Age=0/i);
      expect(line, name).toMatch(new RegExp(`Path=${path.replaceAll('/', '\\/')}(;|$)`, 'i'));
    }
    expect(api.calls.filter((call) => call.path === '/v1/auth/sessions/revocation').map((call) => call.body)).toEqual([{ refreshToken: expect.stringMatching(/^rt-/) }]);
  });

  it('expires an old session cookie it cannot unseal without asking the API anything', async () => {
    const answer = await hit('acme.desk.test', '/api/organization', { headers: { cookie: 'nuxt-session=not-sealed-by-this-panel' } });
    expect(cookieLines(answer).some((line) => /^nuxt-session=;.*Max-Age=0/i.test(line))).toBe(true);
    expect(api.calls.filter((call) => call.path.startsWith('/v1/auth/'))).toEqual([]);
  });

  it('clears a session presented on another organization\u2019s subdomain: it is that organization\u2019s anonymous visitor', async () => {
    api.setMe({ tenant: ACME_TENANT });
    const jar = new Jar();
    await signIn(jar, 'acme.desk.test');
    const visitor = new Jar();
    const elsewhere = await hit('globex9.desk.test', '/api/me', { headers: jar.header() });
    expect(elsewhere.status).toBe(401);
    visitor.absorb(elsewhere); // what the browser keeps for globex9: the session it brought is replaced
    const report = await hit('globex9.desk.test', '/api/_auth/session', { headers: visitor.header() });
    expect(JSON.parse(report.body)).not.toHaveProperty('user');
    expect(await hit('globex9.desk.test', '/api/_auth/session', { headers: jar.header() }).then((answer) => JSON.parse(answer.body) as unknown)).not.toHaveProperty('user'); // and never served there
    const page = await hit('globex9.desk.test', '/', { headers: { ...jar.header(), accept: 'text/html', 'sec-fetch-mode': 'navigate' } });
    expect(page.headers.location).toBe('/login');
  });
});

/** ADR-0103 §2 in hosted mode: the consent works on the organization's subdomain, with its own return address and the `__Host-` cookies of an https panel. */
describe('the consent of an MCP authorization on an organization subdomain', () => {
  const T = 'hOsTeDtRaNsAcTiOn0123456789abcdefghijklmnopq';
  const BINDING = 'h0st3dB1nd1ngh0st3dB1nd1ngh0st3dB1nd1ngXYZ1';
  const base = `/v1/oauth/transactions/${T}`;
  const consentJar = (): Jar => {
    const jar = new Jar();
    jar.absorb({ status: 200, body: '', headers: { 'set-cookie': [`__Host-tasuke-mcp-authorization-${T.slice(0, 12)}=${BINDING}; Path=/; Secure; HttpOnly; SameSite=Lax`] } });
    return jar;
  };
  const post = (jar: Jar, path: string, body?: unknown): Promise<Answer> =>
    browse(jar, 'acme.desk.test', path, {
      method: 'POST',
      headers: { origin: 'https://acme.desk.test', 'x-tasuke-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });

  it('reads the consent, signs in with this organization’s return address, binds without a panel session and approves, forwarding the binding every time', async () => {
    api.stub('GET', base, { status: 200, body: { status: 'AWAITING_SIGN_IN', clientName: 'Claude', redirectHost: 'claude.ai', organizationName: 'Acme Corp', agentName: null, scopes: ['mcp:tickets'], expiresAt: '2026-11-08T12:10:00.000Z' } });
    api.stub('POST', `${base}/sign-in`, { status: 201, body: { authorizationUrl: 'https://idp.acme.example/authorize?state=mcp-hosted-1', expiresAt: '2026-11-08T12:10:00.000Z' } });
    api.stub('POST', `${base}/identity`, { status: 200, body: { csrfToken: 'hosted-csrf-token' } });
    api.stub('POST', `${base}/approval`, { status: 200, body: { redirectTo: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s' } });
    const jar = consentJar();

    const consent = await browse(jar, 'acme.desk.test', `/api/oauth/transactions/${T}`);
    expect(consent.status).toBe(200);
    const started = await post(jar, `/api/oauth/transactions/${T}/sign-in`, { provider: 'dev-oidc' });
    expect(json(started)).toEqual({ location: 'https://idp.acme.example/authorize?state=mcp-hosted-1' });
    expect(api.calls.find((call) => call.path === `${base}/sign-in`)?.body).toEqual({ provider: 'dev-oidc', redirectUri: 'https://acme.desk.test/auth/oidc/callback' });
    const back = await browse(jar, 'acme.desk.test', '/auth/oidc/callback?state=mcp-hosted-1&code=good', { headers: page });
    expect(back.headers.location).toBe(`/oauth/consent?transaction=${T}`);
    expect(api.count('/v1/auth/oidc/sessions')).toBe(0);
    const approved = await post(jar, `/api/oauth/transactions/${T}/approval`);
    expect(json(approved)).toEqual({ redirectTo: 'https://claude.ai/api/mcp/auth_callback?code=c&state=s' });
    expect(api.calls.find((call) => call.path === `${base}/approval`)?.body).toEqual({ csrfToken: 'hosted-csrf-token' });
    for (const path of [base, `${base}/sign-in`, `${base}/identity`, `${base}/approval`]) {
      expect(api.calls.find((call) => call.path === path)?.headers['x-tasuke-mcp-browser'], path).toBe(BINDING);
    }
  });
});

/**
 * ADR-0103 §8, §9 in hosted mode: the panel forwards the discovery documents with the visitor's `Host` as `X-Forwarded-Host`, from which the API picks the organization's
 * slug (the panel trusts no `X-Forwarded-Host` of its own). The API answers alike for a subdomain that is nobody's (§8), so the panel forwards those too and adds nothing.
 */
describe('the OAuth discovery documents on an organization subdomain', () => {
  const PATH = '/.well-known/oauth-protected-resource/v1/mcp';
  const DOCUMENT = { resource: 'https://acme.desk.test/v1/mcp', authorization_servers: ['https://acme.desk.test'] };

  it.each(['acme.desk.test', 'nobody.desk.test'])('forwards the document of %s with that host, and answers what the API answered', async (host) => {
    api.stub('GET', PATH, { status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(DOCUMENT), headers: { 'cache-control': 'public, max-age=300' } });
    const answer = await hit(host, PATH, { headers: { 'x-forwarded-host': 'evil.example' } });
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('public, max-age=300');
    expect(json(answer)).toEqual(DOCUMENT);
    const forwarded = api.calls.filter((call) => call.path === PATH);
    expect(forwarded.map((call) => call.headers['x-forwarded-host'])).toEqual([host]);
  });
});
