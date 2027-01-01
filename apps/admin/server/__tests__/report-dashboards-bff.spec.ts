import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** The report dashboards of a product (ADR-0192) as the panel meets them: shape and forward to the API. */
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

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const DASHBOARD = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const CARD = '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const ROUTE = `/products/${PRODUCT}/report-dashboards`;
const definition = { title: 'Creados', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TIME', step: 'WEEK' }], filters: [{ by: 'TOPIC', values: [null] }], shape: 'BARS' };
const card = { ...definition, place: { x: 0, y: 4, w: 12, h: 9 } };
const content = { name: 'Soporte', periodDays: 30, minimumRole: 'AGENT', cards: [card] };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});
const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the report dashboards of a product (ADR-0192)', () => {
  it('lists, reads, creates, saves and deletes them as the agent', async () => {
    api.stub('GET', `/v1${ROUTE}`, { status: 200, body: { items: [] } });
    expect(await (await send(jar, `/api${ROUTE}`)).json()).toEqual({ items: [] });
    expect(callTo('GET', `/v1${ROUTE}`)?.headers.authorization).toMatch(/^Bearer /);

    api.stub('POST', `/v1${ROUTE}`, { status: 201, body: { id: DASHBOARD, version: 1 } });
    expect(await (await mutate(jar, 'POST', `/api${ROUTE}`, content)).json()).toEqual({ id: DASHBOARD, version: 1 });
    expect(callTo('POST', `/v1${ROUTE}`)?.body).toEqual(content);

    const saved = { ...content, cards: [{ id: CARD, ...card }], expectedVersion: 1 };
    api.stub('PUT', `/v1${ROUTE}/${DASHBOARD}`, { status: 409, code: 'CONCURRENT_MODIFICATION' });
    const refused = await mutate(jar, 'PUT', `/api${ROUTE}/${DASHBOARD}`, saved);
    expect(refused.status).toBe(409);
    expect(JSON.stringify(await refused.json())).toContain('CONCURRENT_MODIFICATION');
    expect(callTo('PUT', `/v1${ROUTE}/${DASHBOARD}`)?.body).toEqual(saved);

    api.stub('DELETE', `/v1${ROUTE}/${DASHBOARD}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api${ROUTE}/${DASHBOARD}`)).status).toBe(204);
  });

  it('asks for the figures of a card, the tickets behind one and a card that is not saved', async () => {
    api.stub('GET', `/v1${ROUTE}/${DASHBOARD}/cards/${CARD}/result?from=2026-12-01&to=2026-12-31`, { status: 200, body: { missing: [] } });
    expect((await send(jar, `/api${ROUTE}/${DASHBOARD}/cards/${CARD}/result?from=2026-12-01&to=2026-12-31`)).status).toBe(200);
    const group = encodeURIComponent('["a",null]');
    api.stub('GET', `/v1${ROUTE}/${DASHBOARD}/cards/${CARD}/tickets?from=2026-12-01&to=2026-12-31&group=${group}&limit=20`, { status: 200, body: { items: [], nextCursor: null, total: 0 } });
    expect((await send(jar, `/api${ROUTE}/${DASHBOARD}/cards/${CARD}/tickets?from=2026-12-01&to=2026-12-31&group=${group}&limit=20`)).status).toBe(200);
    api.stub('POST', `/v1${ROUTE}/preview`, { status: 422, code: 'INVALID_REPORT_CARD' });
    const preview = { from: '2026-12-01', to: '2026-12-31', card: definition };
    expect(JSON.stringify(await (await mutate(jar, 'POST', `/api${ROUTE}/preview`, preview)).json())).toContain('INVALID_REPORT_CARD');
    expect(callTo('POST', `/v1${ROUTE}/preview`)?.body).toEqual(preview);
  });

  it('refuses a shape the API would never take, and calls nothing', async () => {
    expect((await send(jar, `/api${ROUTE}/not-an-id`)).status).toBe(422);
    expect((await send(jar, `/api${ROUTE}/${DASHBOARD}/cards/${CARD}/result?from=yesterday&to=2026-12-31`)).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api${ROUTE}`, { ...content, cards: [{ ...card, measure: 'EVERYTHING' }] })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api${ROUTE}`, { ...content, productId: PRODUCT })).status).toBe(422);
    for (const place of [undefined, { ...card.place, w: 2 }, { ...card.place, x: 13 }]) {
      expect((await mutate(jar, 'POST', `/api${ROUTE}`, { ...content, cards: [{ ...card, place }] })).status).toBe(422);
    }
    expect((await mutate(jar, 'POST', `/api${ROUTE}/preview`, { from: '2026-12-01', to: '2026-12-31', card })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
