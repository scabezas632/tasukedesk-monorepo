import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** The automation rules of a product (ADR-0085 §10) as the panel meets them: shape and forward to the API. */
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
const RULE = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';

const rule = {
  id: RULE,
  productId: PRODUCT,
  name: 'Urgentes',
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
};

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the automation rules of a product (ADR-0085)', () => {
  it('lists rule id and name labels for any product member (ADR-0085 §5)', async () => {
    const labels = { items: [{ id: RULE, name: rule.name }] };
    api.stub('GET', `/v1/products/${PRODUCT}/automation-rules/labels`, { status: 200, body: labels });
    const response = await send(jar, `/api/products/${PRODUCT}/automation-rules/labels`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(labels);
    expect(callTo('GET', `/v1/products/${PRODUCT}/automation-rules/labels`)).toBeDefined();
  });

  // ADR-0116 §14, §15: the aliases that point at the product, for the alias condition and the report filters.
  it('reads the aliases of the product as the agent, forwards a refusal, and refuses a product that is not an id', async () => {
    const aliases = { items: [{ id: RULE, label: 'Algo no funciona', groupId: RULE, groupName: 'Portal', available: false }] };
    api.stub('GET', `/v1/products/${PRODUCT}/aliases`, { status: 200, body: aliases });
    const response = await send(jar, `/api/products/${PRODUCT}/aliases`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(aliases);
    expect(callTo('GET', `/v1/products/${PRODUCT}/aliases`)?.headers.authorization).toMatch(/^Bearer /);
    api.stub('GET', `/v1/products/${PRODUCT}/aliases`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await send(jar, `/api/products/${PRODUCT}/aliases`);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect((await send(jar, '/api/products/not-a-uuid/aliases')).status).toBe(422);
  });

  it('lists the rules in apply order', async () => {
    const list = { items: [rule], version: 2 };
    api.stub('GET', `/v1/products/${PRODUCT}/automation-rules`, { status: 200, body: list });
    const response = await send(jar, `/api/products/${PRODUCT}/automation-rules`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
  });

  it('turns a rule off and on through the API', async () => {
    api.stub('POST', `/v1/products/${PRODUCT}/automation-rules/${RULE}/disable`, { status: 204 });
    api.stub('POST', `/v1/products/${PRODUCT}/automation-rules/${RULE}/enable`, { status: 204 });
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules/${RULE}/disable`)).status).toBe(204);
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules/${RULE}/enable`)).status).toBe(204);
    expect(callTo('POST', `/v1/products/${PRODUCT}/automation-rules/${RULE}/disable`)).toBeDefined();
    expect(callTo('POST', `/v1/products/${PRODUCT}/automation-rules/${RULE}/enable`)).toBeDefined();
  });

  it('asks whether a status action works, forwarding the parts of the rule and the answer (ADR-0144 §4)', async () => {
    const answer = { works: false, reason: 'SEVERAL_TRANSITIONS' };
    const body = { trigger: rule.trigger, conditions: rule.conditions, action: { type: 'SET_STATUS_CATEGORY', category: 'OPEN' } };
    const check = `/products/${PRODUCT}/automation-rules/status-check`;
    api.stub('POST', `/v1${check}`, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api${check}`, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('POST', `/v1${check}`)?.body).toEqual(body);
    api.clearCalls();
    expect((await mutate(jar, 'POST', `/api${check}`, { ...body, action: { type: 'SET_PRIORITY', priority: 'HIGH' } })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('tries a rule on a ticket, forwarding the number and the parts of the rule, and the answer (ADR-0148)', async () => {
    const answer = { ticket: { id: RULE, number: 'IBU-1', subject: null }, applies: false, time: null, conditions: { all: [], any: [] }, actions: [] };
    const body = { ticketNumber: 'IBU-1', rule: { trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions } };
    const trial = `/products/${PRODUCT}/automation-rules/trial`;
    api.stub('POST', `/v1${trial}`, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api${trial}`, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('POST', `/v1${trial}`)?.body).toEqual(body);
    api.clearCalls();
    expect((await mutate(jar, 'POST', `/api${trial}`, { ...body, ticketNumber: ' ' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('reads one rule and a page of its runs', async () => {
    const runs = { items: [{ id: '00000000-0000-7000-8000-0000000000a1', ticketId: '00000000-0000-7000-8000-0000000000a2', event: 'TICKET_CREATED', ranAt: '2026-10-24T12:00:00.000Z', actions: [{ type: 'SET_PRIORITY', outcome: 'DONE' }] }], nextCursor: null };
    api.stub('GET', `/v1/products/${PRODUCT}/automation-rules/${RULE}`, { status: 200, body: rule });
    api.stub('GET', `/v1/products/${PRODUCT}/automation-rules/${RULE}/runs?limit=25`, { status: 200, body: runs });
    expect(await (await send(jar, `/api/products/${PRODUCT}/automation-rules/${RULE}`)).json()).toEqual(rule);
    expect(await (await send(jar, `/api/products/${PRODUCT}/automation-rules/${RULE}/runs?limit=25`)).json()).toEqual(runs);
    expect(callTo('GET', `/v1/products/${PRODUCT}/automation-rules/${RULE}/runs?limit=25`)).toBeDefined();
  });

  it('refuses bad ids and bodies before the API sees them, and forwards API problems', async () => {
    expect((await send(jar, '/api/products/not-a-uuid/automation-rules')).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/automation-rules/${RULE}/runs?limit=0`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);

    const invalidCreate = { name: '   ', trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions, stopProcessing: false };
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules`, invalidCreate)).status).toBe(422);
    expect(api.calls).toHaveLength(0);

    api.stub('POST', `/v1/products/${PRODUCT}/automation-rules`, { status: 409, code: 'CONCURRENT_MODIFICATION' });
    const validCreate = { name: 'Nueva', trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions, stopProcessing: false };
    const conflict = await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules`, validCreate);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toMatchObject({ data: { code: 'CONCURRENT_MODIFICATION' } });
  });

  const createBody = { name: 'Nueva', trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions, stopProcessing: false };

  it('creates a rule and forwards the body', async () => {
    api.stub('POST', `/v1/products/${PRODUCT}/automation-rules`, { status: 201, body: { id: RULE, version: 1 } });
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules`, createBody)).status).toBe(200);
    expect(callTo('POST', `/v1/products/${PRODUCT}/automation-rules`)?.body).toEqual(createBody);
  });

  it('updates a rule at the expected version', async () => {
    const updateBody = { ...createBody, name: 'Cambiada', expectedVersion: 2 };
    api.stub('PUT', `/v1/products/${PRODUCT}/automation-rules/${RULE}`, { status: 200, body: { version: 3 } });
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/automation-rules/${RULE}`, updateBody)).status).toBe(200);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/automation-rules/${RULE}`)?.body).toEqual(updateBody);
  });

  it('deletes a rule', async () => {
    api.stub('DELETE', `/v1/products/${PRODUCT}/automation-rules/${RULE}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/products/${PRODUCT}/automation-rules/${RULE}`)).status).toBe(204);
    expect(callTo('DELETE', `/v1/products/${PRODUCT}/automation-rules/${RULE}`)).toBeDefined();
  });

  it('reorders rules with the version of the list', async () => {
    const reorderBody = { ruleIds: [RULE], expectedVersion: 2 };
    api.stub('POST', `/v1/products/${PRODUCT}/automation-rules/reorder`, { status: 200, body: { version: 4 } });
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/automation-rules/reorder`, reorderBody)).status).toBe(200);
    expect(callTo('POST', `/v1/products/${PRODUCT}/automation-rules/reorder`)?.body).toEqual(reorderBody);
  });
});
