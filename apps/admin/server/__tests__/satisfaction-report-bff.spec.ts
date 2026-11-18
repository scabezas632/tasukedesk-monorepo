import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The route of the CSAT report (ADR-0086 §7) as the panel meets it: the built Nuxt server against a stand-in for the API. It checks the SHAPE of the period, passes it to the API through the
 * SDK as the agent and forwards the answer or the Problem Details as they are; whether the period runs forwards and who may read it are the API's to judge.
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
const FROM = '2026-09-29T03:00:00.000Z';
const TO = '2026-10-29T03:00:00.000Z';
const GROUP = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const ALIAS = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const period = new URLSearchParams({ from: FROM, to: TO }).toString();
const upstream = `/v1/products/${PRODUCT}/satisfaction-survey/metrics?${period}`;
const route = `/api/products/${PRODUCT}/satisfaction-survey/metrics?${period}`;
const metrics = {
  from: FROM,
  to: TO,
  sentCount: 4,
  respondedCount: 2,
  responseRatePercent: 50,
  csatPercent: 50,
  positiveCount: 1,
  ratingDistribution: [
    { scale: 'THUMBS', rating: 0, count: 1 },
    { scale: 'THUMBS', rating: 1, count: 1 },
  ],
  lowRatingReasons: [{ reasonId: '00000000-0000-7000-8000-000000000201', count: 1 }],
};

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

describe('the CSAT report of a product (ADR-0086 §7)', () => {
  it('forwards the period to the API as the agent and answers the metrics as they come', async () => {
    api.stub('GET', upstream, { status: 200, body: metrics });
    const response = await send(jar, route);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(metrics);
    expect(api.calls.find((call) => call.method === 'GET' && call.path === upstream)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a period that is not two instants, or a parameter it does not know, before the API sees it', async () => {
    expect((await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics?from=yesterday&to=${TO}`)).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics?from=${FROM}`)).status).toBe(422);
    expect((await send(jar, `${route}&scale=THUMBS`)).status).toBe(422);
    expect((await send(jar, `/api/products/not-a-uuid/satisfaction-survey/metrics?${period}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the group and alias filters of the report and of its breakdown (ADR-0116 §15), and refuses one that is not an id before the API sees it', async () => {
    const entry = new URLSearchParams({ groupId: GROUP, aliasId: ALIAS }).toString();
    api.stub('GET', `${upstream}&${entry}`, { status: 200, body: metrics });
    expect((await send(jar, `${route}&${entry}`)).status).toBe(200);
    expect(api.calls.find((call) => call.method === 'GET' && call.path === `${upstream}&${entry}`)).toBeDefined();
    const breakdown = { from: FROM, to: TO, dimension: 'channel', groups: [] };
    const upstreamBreakdown = `/v1/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=channel&groupId=${GROUP}`;
    api.stub('GET', upstreamBreakdown, { status: 200, body: breakdown });
    const response = await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=channel&groupId=${GROUP}`);
    expect(await response.json()).toEqual(breakdown);
    api.clearCalls();
    expect((await send(jar, `${route}&groupId=portal`)).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=channel&aliasId=portal`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the problem of the API as it comes (an agent without a role in the product)', async () => {
    api.stub('GET', upstream, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await send(jar, route);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
  });

  it('forwards the breakdown of the period by a dimension to the API as the agent, and refuses a dimension it does not know before the API sees it', async () => {
    const breakdown = { from: FROM, to: TO, dimension: 'topic', groups: [{ key: null, sentCount: 4, respondedCount: 2, positiveCount: 1, csatPercent: 50, responseRatePercent: 50 }] };
    const upstreamBreakdown = `/v1/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=topic`;
    api.stub('GET', upstreamBreakdown, { status: 200, body: breakdown });
    const response = await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=topic`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(breakdown);
    expect(api.calls.find((call) => call.method === 'GET' && call.path === upstreamBreakdown)?.headers.authorization).toMatch(/^Bearer /);
    api.clearCalls();
    expect((await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}&dimension=company`)).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/satisfaction-survey/metrics/breakdown?${period}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the internal request metrics of a product (ADR-0110 §6)', () => {
  it('forwards the period to the API as the agent and answers the metrics as they come, refusing a malformed period before the API sees it', async () => {
    const internal = { from: FROM, to: TO, ticketCount: 1, waitingSeconds: 600, byProduct: [{ productId: PRODUCT, name: 'TI', ticketCount: 1, waitingSeconds: 600 }] };
    const upstreamInternal = `/v1/products/${PRODUCT}/internal-request-metrics?${period}`;
    api.stub('GET', upstreamInternal, { status: 200, body: internal });
    const response = await send(jar, `/api/products/${PRODUCT}/internal-request-metrics?${period}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(internal);
    expect(api.calls.find((call) => call.method === 'GET' && call.path === upstreamInternal)?.headers.authorization).toMatch(/^Bearer /);
    api.clearCalls();
    expect((await send(jar, `/api/products/${PRODUCT}/internal-request-metrics?from=yesterday&to=${TO}`)).status).toBe(422);
    expect((await send(jar, `/api/products/not-a-uuid/internal-request-metrics?${period}`)).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/internal-request-metrics?${period}&groupId=${GROUP}`)).status).toBe(422); // ADR-0116 §15 filters the CSAT and time in status reports only
    expect(api.calls).toHaveLength(0);
  });
});
