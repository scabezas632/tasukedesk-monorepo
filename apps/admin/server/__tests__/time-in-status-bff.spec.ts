import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the time in status report (ADR-0114) as the panel meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of the period and of the setting, pass
 * them to the API through the SDK as the agent and forward the answer or the Problem Details as they are; who may read the report or change its role is the API's to judge.
 */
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
const STATUS = '00000000-0000-7000-8000-0000000000a1';
const FROM = '2026-09-29T03:00:00.000Z';
const TO = '2026-10-29T03:00:00.000Z';
const period = new URLSearchParams({ from: FROM, to: TO }).toString();
const upstream = `/v1/products/${PRODUCT}/time-in-status-metrics?${period}`;
const route = `/api/products/${PRODUCT}/time-in-status-metrics?${period}`;
const figures = { ticketCount: 2, totalSeconds: 7200, averageSeconds: 3600, totalBusinessSeconds: 3600, averageBusinessSeconds: 1800 };
const metrics = { from: FROM, to: TO, categories: [{ category: 'OPEN', ...figures, statuses: [{ statusId: STATUS, ...figures }] }] };
const settingUpstream = `/v1/products/${PRODUCT}/time-in-status-report`;
const settingRoute = `/api/products/${PRODUCT}/time-in-status-report`;

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});
const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the time in status report of a product (ADR-0114)', () => {
  it('forwards the period to the API as the agent and answers the metrics as they come', async () => {
    api.stub('GET', upstream, { status: 200, body: metrics });
    const response = await send(jar, route);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(metrics);
    expect(callTo('GET', upstream)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a period that is not two instants, or a parameter it does not know, before the API sees it', async () => {
    expect((await send(jar, `/api/products/${PRODUCT}/time-in-status-metrics?from=yesterday&to=${TO}`)).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/time-in-status-metrics?from=${FROM}`)).status).toBe(422);
    expect((await send(jar, `${route}&scale=THUMBS`)).status).toBe(422);
    expect((await send(jar, `/api/products/not-a-uuid/time-in-status-metrics?${period}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the group and alias filters (ADR-0116 §15), and refuses one that is not an id before the API sees it', async () => {
    const entry = new URLSearchParams({ groupId: '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09', aliasId: '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10' }).toString();
    api.stub('GET', `${upstream}&${entry}`, { status: 200, body: metrics });
    const response = await send(jar, `${route}&${entry}`);
    expect(await response.json()).toEqual(metrics);
    expect(callTo('GET', `${upstream}&${entry}`)?.headers.authorization).toMatch(/^Bearer /);
    api.clearCalls();
    expect((await send(jar, `${route}&aliasId=portal`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the problems of the API as they come: a role below the minimum, and a period that holds too many tickets', async () => {
    api.stub('GET', upstream, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await send(jar, route);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
    api.stub('GET', upstream, { status: 422, code: 'TIME_IN_STATUS_PERIOD_TOO_LARGE' });
    const tooLarge = await send(jar, route);
    expect(tooLarge.status).toBe(422);
    expect(await tooLarge.json()).toMatchObject({ data: { code: 'TIME_IN_STATUS_PERIOD_TOO_LARGE' } });
  });
});

describe('who reads the time in status report (ADR-0114 decision 12)', () => {
  it('reads the setting as the agent and answers it as it is', async () => {
    api.stub('GET', settingUpstream, { status: 200, body: { minimumRole: 'SUPERVISOR' } });
    const response = await send(jar, settingRoute);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ minimumRole: 'SUPERVISOR' });
    expect(callTo('GET', settingUpstream)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('saves the role as the agent and forwards the refusal of the API as it comes', async () => {
    api.stub('PUT', settingUpstream, { status: 204 });
    const saved = await mutate(jar, 'PUT', settingRoute, { minimumRole: 'AGENT' });
    expect(saved.status).toBe(204);
    expect(callTo('PUT', settingUpstream)?.body).toEqual({ minimumRole: 'AGENT' });
    api.stub('PUT', settingUpstream, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    expect((await mutate(jar, 'PUT', settingRoute, { minimumRole: 'AGENT' })).status).toBe(403);
  });

  it('refuses a role it does not know, or a field it does not expect, before the API sees it', async () => {
    api.clearCalls();
    expect((await mutate(jar, 'PUT', settingRoute, { minimumRole: 'TENANT_ADMIN' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', settingRoute, { minimumRole: 'AGENT', extra: 1 })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/products/not-a-uuid/time-in-status-report`, { minimumRole: 'AGENT' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
