import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of ADR-0115 as the panel meets them: the built Nuxt server against a stand-in for the API. They pass the request to the API through the SDK as the agent and forward the
 * answer or the Problem Details as they are; whether a topic or a product may go is the API's to judge.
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
const TOPIC = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const called = (method: string, path: string) => api.calls.some((call) => call.method === method && call.path === path);

describe('deleting a topic (ADR-0115 §2)', () => {
  it('reads where a topic is used as the API answers it', async () => {
    const usages = { topicId: TOPIC, productId: PRODUCT, tickets: { count: 0, capped: false }, children: [], cannedResponses: [], personalCannedResponses: 1, automationRules: [], excludedFromSatisfactionSurvey: true };
    api.stub('GET', `/v1/topics/${TOPIC}/usages`, { status: 200, body: usages });
    const response = await send(jar, `/api/topics/${TOPIC}/usages`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(usages);
  });

  it('deletes a topic answering 204, and forwards a refusal as the API says it', async () => {
    api.stub('DELETE', `/v1/topics/${TOPIC}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/topics/${TOPIC}`)).status).toBe(204);
    expect(called('DELETE', `/v1/topics/${TOPIC}`)).toBe(true);
    api.stub('DELETE', `/v1/topics/${TOPIC}`, { status: 409, code: 'TOPIC_HAS_TICKETS' });
    const refused = await mutate(jar, 'DELETE', `/api/topics/${TOPIC}`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'TOPIC_HAS_TICKETS' } });
  });

  it('refuses a topic id that is not one before asking the API', async () => {
    expect((await mutate(jar, 'DELETE', '/api/topics/not-an-id')).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

describe('deactivating, reactivating and deleting a product (ADR-0115 §3, §4)', () => {
  it('deactivates and reactivates a product answering 204', async () => {
    for (const path of ['deactivate', 'reactivate']) {
      api.stub('POST', `/v1/products/${PRODUCT}/${path}`, { status: 204 });
      expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/${path}`)).status).toBe(204);
      expect(called('POST', `/v1/products/${PRODUCT}/${path}`)).toBe(true);
    }
  });

  it('reads what relates to a product and deletes it, forwarding the refusal of an active one', async () => {
    const none = { teams: 1, statuses: 0, topics: 0, tags: 0, workflowVersions: 0, slaPolicies: 0, automationRules: 0, cannedResponses: 0, contacts: 0, mailboxes: 0, apiKeys: 0, signatureFiles: 0, widgetLogos: 0 };
    const usages = { productId: PRODUCT, active: false, tickets: { count: 0, capped: false }, escalations: { count: 0, capped: false }, toDelete: none, agentsLosingRole: [] };
    api.stub('GET', `/v1/products/${PRODUCT}/usages`, { status: 200, body: usages });
    expect(await (await send(jar, `/api/products/${PRODUCT}/usages`)).json()).toEqual(usages);
    api.stub('DELETE', `/v1/products/${PRODUCT}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/products/${PRODUCT}`)).status).toBe(204);
    api.stub('DELETE', `/v1/products/${PRODUCT}`, { status: 409, code: 'PRODUCT_ACTIVE' });
    const refused = await mutate(jar, 'DELETE', `/api/products/${PRODUCT}`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_ACTIVE' } });
  });
});
