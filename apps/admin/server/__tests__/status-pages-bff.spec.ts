import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0173 §8: the routes of the public status pages. They pass the request through the SDK as the agent; who may change a page is the API's to say. */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const ID = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const BASE = '/v1/status-pages';
const ROUTE = '/api/status-pages';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the public status pages', () => {
  it('reads them, and passes a refusal', async () => {
    api.stub('GET', BASE, { status: 200, body: { baseUrl: 'https://desk.example.test/v1/public/status/', groups: [] } });
    expect(await (await send(jar, ROUTE)).json()).toEqual({ baseUrl: 'https://desk.example.test/v1/public/status/', groups: [] });
    api.stub('GET', BASE, { status: 403, code: 'SERVICE_CATALOG_NOT_ALLOWED' });
    const refused = await send(jar, ROUTE);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'SERVICE_CATALOG_NOT_ALLOWED' } });
  });

  it.each([
    ['PATCH', '/settings', { timeZone: 'America/Santiago', showsUngrouped: true, history: 'BARS' }],
    ['PUT', '/general/switch', { on: true, timeZone: 'America/Santiago' }],
    ['PUT', `/${ID}/switch`, { on: false }],
    ['PUT', `/${ID}/address`, { domain: null, slug: 'obras' }],
    ['PUT', '/general/address', { domain: 'status.example.test', slug: null }],
  ] as const)('%s %s asks the API the same', async (method, path, body) => {
    api.stub(method, `${BASE}${path}`, { status: 204 });
    expect((await mutate(jar, method, `${ROUTE}${path}`, body)).status).toBe(204);
    expect(callTo(method, `${BASE}${path}`)?.body).toEqual(body);
  });

  it('refuses what is not the shape of a request, before asking the API', async () => {
    for (const body of [{ timeZone: '' }, { showsUngrouped: 'yes' }, { history: 'CHART' }, { other: true }]) expect((await mutate(jar, 'PATCH', `${ROUTE}/settings`, body)).status).toBe(422);
    for (const body of [{}, { on: 'yes' }, { on: true, slug: 'x' }]) expect((await mutate(jar, 'PUT', `${ROUTE}/${ID}/switch`, body)).status).toBe(422);
    for (const body of [{}, { slug: 'x' }, { domain: null, slug: '' }, { domain: '', slug: null }, { domain: null, slug: 'x', on: true }]) expect((await mutate(jar, 'PUT', `${ROUTE}/general/address`, body)).status).toBe(422);
    expect((await mutate(jar, 'PUT', `${ROUTE}/nope/switch`, { on: true })).status).toBe(422);
    expect((await send(jar, `${ROUTE}/nope/preview`)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('shows how a page looks as a document that runs nothing, in the language of who looks', async () => {
    api.stub('GET', `${BASE}/${ID}/preview`, { status: 200, body: '<!doctype html><h1>Estado de iBuilder</h1>', contentType: 'text/html; charset=utf-8' });
    const answer = await send(jar, `${ROUTE}/${ID}/preview`, { headers: { 'accept-language': 'en-US,en;q=0.9' } });
    expect(await answer.text()).toBe('<!doctype html><h1>Estado de iBuilder</h1>');
    expect(callTo('GET', `${BASE}/${ID}/preview`)?.headers['accept-language']).toBe('en-US,en;q=0.9');
    expect(Object.fromEntries(['content-type', 'cache-control', 'x-content-type-options'].map((name) => [name, answer.headers.get(name)]))).toEqual({
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    });
    const policy = answer.headers.get('content-security-policy')?.split('; ');
    expect(policy).toEqual(expect.arrayContaining(["default-src 'none'", "form-action 'none'", "frame-ancestors 'none'", "base-uri 'none'", 'sandbox']));
    expect(policy?.some((directive) => directive.startsWith('script-src'))).toBe(false);

    api.stub('GET', `${BASE}/general/preview`, { status: 403, code: 'SERVICE_CATALOG_NOT_ALLOWED' });
    const refused = await send(jar, `${ROUTE}/general/preview`);
    expect([refused.status, refused.headers.get('content-type')]).toEqual([403, expect.stringContaining('application/json')]);
  });
});
