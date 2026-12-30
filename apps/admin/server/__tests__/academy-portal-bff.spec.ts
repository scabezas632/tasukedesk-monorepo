import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0176: the routes of the portal of an academy, of a product and of a group. They pass the request through the SDK as the agent; who may set one up is the API's to say. */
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
const OWNERS = [`products/${ID}`, `product-groups/${ID}`] as const;
const text = { es: 'Bienvenido', en: '' };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe.each(OWNERS)('the portal of %s', (owner) => {
  const [path, route] = [`/v1/knowledge/${owner}/portal`, `/api/knowledge/${owner}/portal`];

  it('is read, and a refusal passes', async () => {
    api.stub('GET', path, { status: 200, body: { on: false, domains: [] } });
    expect(await (await send(jar, route)).json()).toEqual({ on: false, domains: [] });
    api.stub('GET', path, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await send(jar, route);
    expect([refused.status, await refused.json()]).toMatchObject([403, { data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } }]);
  });

  it('is changed with only what is sent, and says why it could not be', async () => {
    const body = { on: true, domain: 'academia.example.com', accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar', language: 'browser', welcome: { title: text, text }, links: [{ label: text, url: 'https://example.com' }], headerColor: '#1e3a8a' };
    api.stub('PATCH', path, { status: 204 });
    expect((await mutate(jar, 'PATCH', route, body)).status).toBe(204);
    expect(callTo('PATCH', path)?.body).toEqual(body);
    api.stub('PATCH', path, { status: 409, code: 'ACADEMY_PORTAL_DOMAIN_TAKEN' });
    const refused = await mutate(jar, 'PATCH', route, { on: true });
    expect([refused.status, await refused.json()]).toMatchObject([409, { data: { code: 'ACADEMY_PORTAL_DOMAIN_TAKEN' } }]);
  });

  it('is drawn with what is being written, as a document that runs nothing', async () => {
    api.stub('POST', `${path}/preview`, { status: 200, body: '<!doctype html><h1>Bienvenido</h1>', contentType: 'text/html; charset=utf-8' });
    const body = { locale: 'es', accountName: null, welcome: { title: text, text }, links: [], headerColor: null };
    const answer = await mutate(jar, 'POST', `${route}/preview`, body);
    expect([answer.status, await answer.text()]).toEqual([200, '<!doctype html><h1>Bienvenido</h1>']);
    expect(callTo('POST', `${path}/preview`)?.body).toEqual(body);
    expect([answer.headers.get('content-type'), answer.headers.get('cache-control')]).toEqual(['text/html; charset=utf-8', 'no-store']);
    expect(answer.headers.get('content-security-policy')?.split('; ')).toEqual(expect.arrayContaining(["default-src 'none'", 'font-src data:', "form-action 'none'", 'sandbox']));
  });

  it('refuses what is not the shape of a request, before asking the API', async () => {
    for (const body of [{ on: 'yes' }, { language: 'fr' }, { welcome: { title: 'Hola' } }, { links: [{ url: 'https://example.com' }] }, { headerColor: 'blue' }, { other: true }]) expect((await mutate(jar, 'PATCH', route, body)).status).toBe(422);
    for (const body of [{}, { locale: 'browser' }, { locale: 'es', on: true }]) expect((await mutate(jar, 'POST', `${route}/preview`, body)).status).toBe(422);
    expect((await send(jar, route.replace(ID, 'nope'))).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it(`${owner.startsWith('product-groups') ? 'takes' : 'does not take'} a name`, async () => {
    api.stub('PATCH', path, { status: 204 });
    expect((await mutate(jar, 'PATCH', route, { name: 'Academia' })).status).toBe(owner.startsWith('product-groups') ? 204 : 422);
  });
});
