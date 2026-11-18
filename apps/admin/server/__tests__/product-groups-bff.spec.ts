import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of ADR-0116's product groups as the panel meets them: the built Nuxt server against a stand-in for the API. They pass the request through the SDK as the agent and forward
 * the answer or the Problem Details as they are; who may manage a group (the administrator of the organization) is the API's to say.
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

const GROUP = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const BASE = `/v1/product-groups/${GROUP}`;

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('reading product groups', () => {
  it('lists the groups and reads one as the API answers them', async () => {
    const list = { items: [{ id: GROUP, name: 'Suite', memberIds: [PRODUCT], aliasCount: 1, customerIdentityConfigured: false }] };
    api.stub('GET', '/v1/product-groups', { status: 200, body: list });
    expect(await (await send(jar, '/api/product-groups')).json()).toEqual(list);
    const group = { id: GROUP, name: 'Suite', memberIds: [PRODUCT], aliases: [], customerIdentity: null, createdAt: '2026-11-17T10:00:00.000Z', updatedAt: '2026-11-17T10:00:00.000Z' };
    api.stub('GET', BASE, { status: 200, body: group });
    expect(await (await send(jar, `/api/product-groups/${GROUP}`)).json()).toEqual(group);
  });

  it('forwards a refusal as the API says it', async () => {
    api.stub('GET', BASE, { status: 404, code: 'PRODUCT_GROUP_NOT_FOUND' });
    const refused = await send(jar, `/api/product-groups/${GROUP}`);
    expect(refused.status).toBe(404);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_GROUP_NOT_FOUND' } });
  });

  it('refuses a group id that is not one before asking the API', async () => {
    expect((await send(jar, '/api/product-groups/not-an-id')).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

describe('changing product groups', () => {
  it('creates a group with its name and answers its id', async () => {
    api.stub('POST', '/v1/product-groups', { status: 201, body: { id: GROUP } });
    const created = await mutate(jar, 'POST', '/api/product-groups', { name: 'Suite' });
    expect(await created.json()).toEqual({ id: GROUP });
    expect(callTo('POST', '/v1/product-groups')?.body).toEqual({ name: 'Suite' });
  });

  it('refuses a body that is not the shape of a group before asking the API', async () => {
    expect((await mutate(jar, 'POST', '/api/product-groups', { name: '', extra: true })).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('renames, configures the customer identity of and deletes a group, answering 204', async () => {
    api.stub('PUT', `${BASE}/name`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/name`, { name: 'Suite 2' })).status).toBe(204);
    expect(callTo('PUT', `${BASE}/name`)?.body).toEqual({ name: 'Suite 2' });
    const identity = { issuer: 'https://suite.test', jwksUri: 'https://suite.test/jwks', algorithms: ['ES256'], allowedOrigins: ['https://suite.test'] };
    api.stub('PUT', `${BASE}/customer-identity`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/customer-identity`, identity)).status).toBe(204);
    expect(callTo('PUT', `${BASE}/customer-identity`)?.body).toEqual(identity);
    api.stub('DELETE', BASE, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/product-groups/${GROUP}`)).status).toBe(204);
    expect(callTo('DELETE', BASE)).toBeDefined();
  });

  it('adds and removes a product of the group, forwarding a refusal as the API says it', async () => {
    api.stub('POST', `${BASE}/members`, { status: 204 });
    expect((await mutate(jar, 'POST', `/api/product-groups/${GROUP}/members`, { productId: PRODUCT })).status).toBe(204);
    expect(callTo('POST', `${BASE}/members`)?.body).toEqual({ productId: PRODUCT });
    api.stub('DELETE', `${BASE}/members/${PRODUCT}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/product-groups/${GROUP}/members/${PRODUCT}`)).status).toBe(204);
    api.stub('POST', `${BASE}/members`, { status: 409, code: 'PRODUCT_GROUP_MEMBER_ALREADY_EXISTS' });
    const refused = await mutate(jar, 'POST', `/api/product-groups/${GROUP}/members`, { productId: PRODUCT });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_GROUP_MEMBER_ALREADY_EXISTS' } });
  });

  it('refuses a product id that is not one before asking the API', async () => {
    expect((await mutate(jar, 'DELETE', `/api/product-groups/${GROUP}/members/not-an-id`)).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/product-groups/${GROUP}/members`, { productId: 'not-an-id' })).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

describe('the aliases of a product group', () => {
  const ALIAS = '5e2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
  const TOPIC = '7a2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';

  it('adds, renames, reorders and removes an alias, forwarding each body as it is', async () => {
    api.stub('POST', `${BASE}/aliases`, { status: 201, body: { id: ALIAS } });
    const added = await mutate(jar, 'POST', `/api/product-groups/${GROUP}/aliases`, { productId: PRODUCT, topicId: TOPIC, label: 'Pagos' });
    expect(await added.json()).toEqual({ id: ALIAS });
    expect(callTo('POST', `${BASE}/aliases`)?.body).toEqual({ productId: PRODUCT, topicId: TOPIC, label: 'Pagos' });
    api.stub('PUT', `${BASE}/aliases/${ALIAS}/label`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/aliases/${ALIAS}/label`, { label: 'Cobros' })).status).toBe(204);
    expect(callTo('PUT', `${BASE}/aliases/${ALIAS}/label`)?.body).toEqual({ label: 'Cobros' });
    api.stub('PUT', `${BASE}/aliases/order`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/aliases/order`, { aliasIds: [ALIAS] })).status).toBe(204);
    expect(callTo('PUT', `${BASE}/aliases/order`)?.body).toEqual({ aliasIds: [ALIAS] });
    api.stub('DELETE', `${BASE}/aliases/${ALIAS}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/product-groups/${GROUP}/aliases/${ALIAS}`)).status).toBe(204);
    expect(callTo('DELETE', `${BASE}/aliases/${ALIAS}`)).toBeDefined();
  });

  it('forwards a refusal of an alias as the API says it', async () => {
    api.stub('POST', `${BASE}/aliases`, { status: 409, code: 'ALIAS_LABEL_TAKEN' });
    const refused = await mutate(jar, 'POST', `/api/product-groups/${GROUP}/aliases`, { productId: PRODUCT, topicId: TOPIC });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'ALIAS_LABEL_TAKEN' } });
  });

  it('refuses an alias body or id that is not one before asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/product-groups/${GROUP}/aliases`, { productId: PRODUCT, topicId: 'not-an-id' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/aliases/${ALIAS}/label`, { label: '' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/aliases/order`, { aliasIds: ['not-an-id'] })).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api/product-groups/${GROUP}/aliases/not-an-id`)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('reads the level-1 topics of each product of the group, and says which products the agent cannot read', async () => {
    const OTHER = '2b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
    api.stub('GET', BASE, { status: 200, body: { id: GROUP, name: 'Suite', memberIds: [PRODUCT, OTHER], aliases: [], customerIdentity: null, createdAt: '2026-11-17T10:00:00.000Z', updatedAt: '2026-11-17T10:00:00.000Z' } });
    const topic = (id: string, name: string, depth: number, archived = false) => ({ id, name, archived, productId: PRODUCT, parentTopicId: depth === 1 ? null : TOPIC, depth });
    api.stub('GET', `/v1/products/${PRODUCT}/topics?limit=100`, { status: 200, body: { items: [topic(TOPIC, 'Cobros', 1), topic(ALIAS, 'Tarjetas', 2), topic(OTHER, 'Antiguo', 1, true)], nextCursor: null } });
    api.stub('GET', `/v1/products/${OTHER}/topics?limit=100`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const read = await send(jar, `/api/product-groups/${GROUP}/topics`);
    expect(await read.json()).toEqual({
      items: [
        { productId: PRODUCT, topics: [{ id: TOPIC, name: 'Cobros', archived: false }, { id: OTHER, name: 'Antiguo', archived: true }] },
        { productId: OTHER, topics: null },
      ],
    });
  });
});

describe('the widget appearance of a product group', () => {
  const VIEW = { options: { radius: 8 }, organization: {}, resolved: { radius: 8 } };

  it('reads and replaces the options of the group, answering its view', async () => {
    api.stub('GET', `${BASE}/widget-appearance`, { status: 200, body: VIEW });
    expect(await (await send(jar, `/api/product-groups/${GROUP}/widget-appearance`)).json()).toEqual(VIEW);
    api.stub('PUT', `${BASE}/widget-appearance`, { status: 200, body: VIEW });
    const saved = await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/widget-appearance`, { radius: 8 });
    expect(await saved.json()).toEqual(VIEW);
    expect(callTo('PUT', `${BASE}/widget-appearance`)?.body).toEqual({ radius: 8 });
  });

  it('forwards a contrast refusal with its violations', async () => {
    const violations = [{ theme: 'light', pair: 'accent/surface', ratio: 1.6, required: 4.5, field: 'colors.light.accent', suggestion: '#0f5c56' }];
    api.stub('PUT', `${BASE}/widget-appearance`, { status: 422, code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', members: { violations } });
    const refused = await mutate(jar, 'PUT', `/api/product-groups/${GROUP}/widget-appearance`, { colors: { light: { accent: '#e0f2f1' } } });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'WIDGET_APPEARANCE_CONTRAST_INSUFFICIENT', violations } });
  });
});
