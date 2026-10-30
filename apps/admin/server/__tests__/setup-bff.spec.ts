import { request } from 'node:http';
import { fileURLToPath } from 'node:url';
import { fetch, setup, url } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * ADR-0052 through the built Nuxt server: a self-hosted panel on ONE public address (`PUBLIC_URL`, no `NUXT_PANEL_ORIGIN`) and the «Configurar Tasuke» screen that claims the
 * first administrator with the setup code of the API log. Its own file: the environment of a built server is fixed per file. The stand-in API accepts the code `GOOD-CODE`.
 */
const api = await startFakeApi();
afterAll(() => api.close());

const PUBLIC_URL = 'https://desk.example.com';
await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    PUBLIC_URL,
    NUXT_AGENT_PROVIDERS: JSON.stringify([
      { name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' },
      { name: 'dev-oidc', label: 'Dev OIDC', kind: 'OIDC' },
    ]),
  }),
});

beforeEach(() => api.reset());

const claim = (body: unknown, origin = PUBLIC_URL) =>
  fetch('/api/setup', { method: 'POST', headers: { origin, 'x-tasuke-csrf': '1', 'content-type': 'application/json' }, body: JSON.stringify(body) });

describe('the panel on PUBLIC_URL (ADR-0052)', () => {
  it('sends the sign-ins back to PUBLIC_URL and names its cookies __Host- (an https address)', async () => {
    const response = await fetch('/api/auth/login/dev-oidc', { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${PUBLIC_URL}/auth/oidc/callback` });
    expect(response.headers.getSetCookie().some((line) => line.startsWith('__Host-tasuke-oidc='))).toBe(true);
  });

  it('checks the Origin of a mutating route against PUBLIC_URL', async () => {
    const refused = await claim({ code: 'GOOD-CODE', provider: 'dev-oidc' }, new URL(url('/')).origin);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'CROSS_ORIGIN_REJECTED' } });
  });
});

describe('«Configurar Tasuke»: the first administrator claimed with the setup code (ADR-0052)', () => {
  it('tells an anonymous visitor whether the installation waits for its administrator, with the providers of the code flow only', async () => {
    api.stub('GET', '/v1/installation/setup', { status: 200, body: { status: 'UNCLAIMED' } });
    const response = await fetch('/api/setup');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'UNCLAIMED', providers: [{ name: 'dev-oidc', label: 'Dev OIDC' }] });
  });

  it('says CLAIMED, with no providers, once the installation has an administrator', async () => {
    api.stub('GET', '/v1/installation/setup', { status: 200, body: { status: 'CLAIMED' } });
    expect(await (await fetch('/api/setup')).json()).toEqual({ status: 'CLAIMED', providers: [] });
  });

  it('starts the sign-in with the code and answers where to send the browser, keeping the state in the sealed cookie of the code flow', async () => {
    const response = await claim({ code: ' GOOD-CODE ', provider: 'dev-oidc' });
    expect(response.status).toBe(200);
    const { location } = (await response.json()) as { location: string };
    expect(new URL(location).searchParams.get('state')).toBe('api-state-1');
    expect(api.calls.find((call) => call.path === '/v1/auth/oidc/authorizations')?.body).toEqual({ provider: 'dev-oidc', redirectUri: `${PUBLIC_URL}/auth/oidc/callback`, setupCode: 'GOOD-CODE' });
    expect(response.headers.getSetCookie().some((line) => line.startsWith('__Host-tasuke-oidc='))).toBe(true);
  });

  it('says the code is not valid when the API refuses the start', async () => {
    const response = await claim({ code: 'WRONG', provider: 'dev-oidc' });
    expect(response.status).toBe(400); // never a 401, which the SPA reads as an ended session
    expect(await response.json()).toMatchObject({ data: { code: 'SETUP_CODE_INVALID' } });
  });

  it('never reads another refusal of the start as a wrong code (still never a 401)', async () => {
    const response = await claim({ code: 'other-refusal', provider: 'dev-oidc' });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ data: { code: 'AUTHENTICATION_FAILED' } });
  });

  it('passes the brake of the API on with its Retry-After', async () => {
    const response = await claim({ code: 'rate-limited', provider: 'dev-oidc' });
    expect([response.status, response.headers.get('retry-after')]).toEqual([429, '7']);
    expect(await response.json()).toMatchObject({ data: { code: 'RATE_LIMITED' } });
  });

  it.each([
    ['a bridge', { code: 'GOOD-CODE', provider: 'dev-idp' }, 404],
    ['an unknown provider', { code: 'GOOD-CODE', provider: 'nope' }, 404],
    ['no code', { provider: 'dev-oidc' }, 422],
  ])('refuses %s without asking the API', async (_, body, status) => {
    expect((await claim(body)).status).toBe(status);
    expect(api.count('/v1/auth/oidc/authorizations')).toBe(0);
  });

  it('serves the setup page to an anonymous browser instead of sending it to /login', async () => {
    const answer = await new Promise<{ status: number; location: string | undefined }>((resolve, reject) => {
      const target = new URL(url('/setup'));
      const req = request({ host: target.hostname, port: target.port, path: target.pathname, headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' } }, (response) => {
        response.resume();
        response.on('end', () => resolve({ status: response.statusCode ?? 0, location: response.headers.location }));
      });
      req.on('error', reject);
      req.end();
    });
    expect(answer).toEqual({ status: 200, location: undefined });
  });
});
