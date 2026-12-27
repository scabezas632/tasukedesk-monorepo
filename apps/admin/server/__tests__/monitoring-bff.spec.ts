import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0173 §6, §7: the routes of the connections with a monitoring tool and of its services. They pass the request through the SDK as the agent; who may do what is the API's to say. */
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
const BASE = `/v1/monitoring/connections/${ID}`;
const ROUTE = `/api/monitoring/connections/${ID}`;

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the services of the monitoring', () => {
  const SERVICES = '/v1/monitoring/services';
  it('lists them, and passes a refusal', async () => {
    api.stub('GET', SERVICES, { status: 200, body: { items: [] } });
    expect(await (await send(jar, '/api/monitoring/services')).json()).toEqual({ items: [] });
    api.stub('GET', SERVICES, { status: 403, code: 'MONITORING_NOT_ALLOWED' });
    const refused = await send(jar, '/api/monitoring/services');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'MONITORING_NOT_ALLOWED' } });
  });

  it.each([
    ['POST', '/api/monitoring/services', SERVICES, { names: ['reports-api', 'reports-worker'], componentIds: [ID] }],
    ['PUT', `/api/monitoring/services/${ID}/components`, `${SERVICES}/${ID}/components`, { componentIds: [] }],
    ['DELETE', `/api/monitoring/services/${ID}`, `${SERVICES}/${ID}`, undefined],
  ] as const)('%s %s asks the API the same', async (method, route, path, body) => {
    api.stub(method, path, { status: 204 });
    expect((await mutate(jar, method, route, body)).status).toBe(204);
    expect(callTo(method, path)?.body ?? undefined).toEqual(body);
  });

  it('refuses what is not the shape of a request, before asking the API', async () => {
    const wrong = [{}, { names: [], componentIds: [ID] }, { names: ['x'], componentIds: [] }, { names: ['x'], componentIds: ['nope'] }, { names: [''], componentIds: [ID] }, { names: ['x'], componentIds: [ID], other: true }];
    for (const body of wrong) expect((await mutate(jar, 'POST', '/api/monitoring/services', body)).status).toBe(422);
    for (const body of [{}, { componentIds: ['nope'] }, { componentIds: [], other: true }]) expect((await mutate(jar, 'PUT', `/api/monitoring/services/${ID}/components`, body)).status).toBe(422);
    expect((await mutate(jar, 'DELETE', '/api/monitoring/services/nope', undefined)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

describe('the connections with a monitoring tool', () => {
  it('lists them, counting the ignored signals from the moment that is asked, and passes a refusal', async () => {
    const since = '2026-12-26T03:00:00.000Z';
    api.stub('GET', `/v1/monitoring/connections?ignoredSince=${encodeURIComponent(since)}`, { status: 200, body: { items: [] } });
    expect(await (await send(jar, `/api/monitoring/connections?ignoredSince=${encodeURIComponent(since)}`)).json()).toEqual({ items: [] });
    api.stub('GET', '/v1/monitoring/connections', { status: 403, code: 'MONITORING_NOT_ALLOWED' });
    const refused = await send(jar, '/api/monitoring/connections');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'MONITORING_NOT_ALLOWED' } });
  });

  it.each([
    [null, undefined],
    ['https://api.example.test/v1/monitoring/signals', 'https://api.example.test/v1/monitoring/signals'],
  ])('reads one, saying the address of the panel when the API says %s', async (signalsUrl, expected) => {
    api.stub('GET', BASE, { status: 200, body: { id: ID, signalsUrl } });
    expect(await (await send(jar, ROUTE)).json()).toEqual({ id: ID, signalsUrl: expected ?? `${panelOrigin()}/v1/monitoring/signals` });
  });

  it('reads its signals a page at a time, all of them or the ignored ones', async () => {
    const page = { items: [], nextCursor: null };
    api.stub('GET', `${BASE}/signals?ignored=true&limit=30&cursor=abc`, { status: 200, body: page });
    expect(await (await send(jar, `${ROUTE}/signals?ignored=true&limit=30&cursor=abc`)).json()).toEqual(page);
  });

  it('answers a new key once and keeps it out of every cache', async () => {
    const made = { id: ID, key: 'tsm_1', signalsUrl: 'https://desk.test/v1/monitoring/signals' };
    api.stub('POST', '/v1/monitoring/connections', { status: 201, body: made });
    const created = await mutate(jar, 'POST', '/api/monitoring/connections', { tool: 'GRAFANA', name: 'Grafana', serviceLabel: 'job' });
    expect([created.status, created.headers.get('cache-control'), await created.json()]).toEqual([201, 'no-store', made]);
    expect(callTo('POST', '/v1/monitoring/connections')?.body).toEqual({ tool: 'GRAFANA', name: 'Grafana', serviceLabel: 'job' });
    const rotation = { key: 'tsm_2', previousKeyValidUntil: '2026-12-27T10:42:00.000Z' };
    api.stub('POST', `${BASE}/key-rotation`, { status: 201, body: rotation });
    const rotated = await mutate(jar, 'POST', `${ROUTE}/key-rotation`, { keyPrefix: 'tsm_1' });
    expect([rotated.status, rotated.headers.get('cache-control'), await rotated.json()]).toEqual([201, 'no-store', rotation]);
    expect(callTo('POST', `${BASE}/key-rotation`)?.body).toEqual({ keyPrefix: 'tsm_1' });
  });

  it.each([
    ['PUT', ROUTE, BASE, { name: 'Alertas', serviceLabel: 'app' }],
    ['DELETE', `${ROUTE}/previous-key?keyPrefix=tsm_1`, `${BASE}/previous-key?keyPrefix=tsm_1`, undefined],
    ['POST', `${ROUTE}/revocation`, `${BASE}/revocation`, undefined],
  ] as const)('%s %s asks the API the same', async (method, route, path, body) => {
    api.stub(method, path, { status: 204 });
    expect((await mutate(jar, method, route, body)).status).toBe(204);
    expect(callTo(method, path)?.body ?? undefined).toEqual(body);
  });

  it('refuses what is not the shape of a request, before asking the API', async () => {
    expect((await mutate(jar, 'POST', '/api/monitoring/connections', { tool: 'NAGIOS', name: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', ROUTE, { name: '' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/monitoring/connections/nope/revocation', undefined)).status).toBe(422);
    expect((await send(jar, `${ROUTE}/signals?ignored=maybe`)).status).toBe(422);
    for (const query of ['', '?keyPrefix=', '?keyPrefix=tsm_1&other=true']) expect((await mutate(jar, 'DELETE', `${ROUTE}/previous-key${query}`, undefined)).status).toBe(422);
    for (const body of [undefined, {}, { keyPrefix: '' }, { keyPrefix: 'tsm_1', other: true }]) expect((await mutate(jar, 'POST', `${ROUTE}/key-rotation`, body)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});
