import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** The custom field catalog of a product and the values of a ticket (ADR-0118 §2-§5, §9, §10) as the panel meets them: shape and forward to the API. */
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
const FIELD = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const OTHER = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const TOPIC = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const TICKET = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a0a';
const base = `/v1/products/${PRODUCT}/custom-fields`;
const panel = `/api/products/${PRODUCT}/custom-fields`;

const field = {
  id: FIELD,
  key: 'platform',
  label: 'Plataforma',
  help: null,
  type: 'SELECT',
  fill: 'MANUAL',
  options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }],
  defaultRule: 'OPTIONAL',
  visibleToCustomer: true,
  sharedWithIntegrations: false,
  condition: null,
  archived: false,
};

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the custom field catalog of a product (ADR-0118 §2, §9)', () => {
  it('reads the catalog as the agent and forwards a refusal', async () => {
    const catalog = { productId: PRODUCT, maxActiveFields: 20, fields: [field], topicRules: [{ topicId: TOPIC, fieldId: FIELD, rule: 'REQUIRED' }] };
    api.stub('GET', base, { status: 200, body: catalog });
    const response = await send(jar, panel);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(catalog);
    expect(callTo('GET', base)?.headers.authorization).toMatch(/^Bearer /);

    api.stub('GET', base, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await send(jar, panel);
    expect(refused.status).toBe(403);
    expect(JSON.stringify(await refused.json())).toContain('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
  });

  it('adds a MANUAL field with its options and condition, and answers its id', async () => {
    api.stub('POST', base, { status: 201, body: { id: FIELD } });
    const body = { key: 'appVersion', type: 'TEXT', label: 'Versión de la app', defaultRule: 'HIDDEN', condition: { fieldId: OTHER, values: ['app'], raiseTo: 'REQUIRED' } };
    const response = await mutate(jar, 'POST', panel, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: FIELD });
    expect(callTo('POST', base)?.body).toEqual(body);
  });

  // ADR-0118 §2, §7, §8: the fill, the source of a list's options and the trust of a context value go to the API, which decides which combinations hold.
  it('adds a suggested list of site options and a context field with its trust', async () => {
    api.stub('POST', base, { status: 201, body: { id: FIELD } });
    const host = { key: 'projectId', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST', label: 'Obra', options: [] };
    expect((await mutate(jar, 'POST', panel, host)).status).toBe(200);
    expect(callTo('POST', base)?.body).toEqual(host);
    api.clearCalls();
    const plan = { key: 'plan', type: 'TEXT', fill: 'CONTEXT', source: 'STATIC', trust: 'TOKEN', label: 'Plan', visibleToCustomer: false };
    expect((await mutate(jar, 'POST', panel, plan)).status).toBe(200);
    expect(callTo('POST', base)?.body).toEqual(plan);
  });

  // ADR-0118 Q8: a multiple selection, of fixed options or of site options.
  it('adds a MULTI_SELECT, with fixed options or of site options', async () => {
    api.stub('POST', base, { status: 201, body: { id: FIELD } });
    for (const field of [{ key: 'modules', type: 'MULTI_SELECT', label: 'Módulos', options: [{ value: 'planos', label: 'Planos' }] }, { key: 'sites', type: 'MULTI_SELECT', source: 'HOST', label: 'Obras', options: [] }]) {
      expect((await mutate(jar, 'POST', panel, field)).status).toBe(200);
      expect(callTo('POST', base)?.body).toEqual(field);
      api.clearCalls();
    }
  });

  it('refuses a malformed field before the API sees it: a key that is not one, an unknown fill, source or trust, an unknown member', async () => {
    for (const body of [
      { key: '1st', type: 'TEXT', label: 'Uno' },
      { key: 'ok', type: 'TEXT', label: 'Uno', fill: 'AUTO' },
      { key: 'ok', type: 'SELECT', label: 'Uno', source: 'TOKEN' },
      { key: 'ok', type: 'TEXT', label: 'Uno', fill: 'CONTEXT', trust: 'COOKIE' },
      { key: 'ok', type: 'COLOR', label: 'Uno' },
      { key: 'ok', type: 'TEXT', label: '   ' },
      { key: 'ok', type: 'TEXT', label: 'Uno', archived: true },
    ]) {
      expect((await mutate(jar, 'POST', panel, body)).status).toBe(422);
    }
    expect((await send(jar, '/api/products/not-a-uuid/custom-fields')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the catalog refusals with their members', async () => {
    api.stub('POST', base, { status: 422, code: 'CUSTOM_FIELD_CONDITION_INVALID', reason: 'CYCLE' });
    const refused = await mutate(jar, 'POST', panel, { key: 'b', type: 'TEXT', label: 'B' });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'CUSTOM_FIELD_CONDITION_INVALID', reason: 'CYCLE' } });
  });

  it('changes the editable part of a field, which must be whole', async () => {
    api.stub('PUT', `${base}/${FIELD}`, { status: 204 });
    const change = { label: 'Plataforma', help: 'Dónde ocurre', options: field.options, defaultRule: 'OPTIONAL', visibleToCustomer: true, sharedWithIntegrations: false, condition: null };
    expect((await mutate(jar, 'PUT', `${panel}/${FIELD}`, change)).status).toBe(204);
    expect(callTo('PUT', `${base}/${FIELD}`)?.body).toEqual(change);
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `${panel}/${FIELD}`, { label: 'Plataforma' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `${panel}/${FIELD}`, { ...change, key: 'other' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('orders the active fields, and archives and restores one', async () => {
    api.stub('PUT', `${base}/order`, { status: 204 });
    api.stub('POST', `${base}/${FIELD}/archive`, { status: 204 });
    api.stub('POST', `${base}/${FIELD}/restore`, { status: 409, code: 'CUSTOM_FIELD_LIMIT_REACHED', members: { limit: 20 } });
    expect((await mutate(jar, 'PUT', `${panel}/order`, { fieldIds: [OTHER, FIELD] })).status).toBe(204);
    expect(callTo('PUT', `${base}/order`)?.body).toEqual({ fieldIds: [OTHER, FIELD] });
    expect((await mutate(jar, 'POST', `${panel}/${FIELD}/archive`)).status).toBe(204);
    expect(callTo('POST', `${base}/${FIELD}/archive`)).toBeDefined();
    const limit = await mutate(jar, 'POST', `${panel}/${FIELD}/restore`);
    expect(limit.status).toBe(409);
    expect(await limit.json()).toMatchObject({ data: { code: 'CUSTOM_FIELD_LIMIT_REACHED', limit: 20 } });
    expect((await mutate(jar, 'PUT', `${panel}/order`, { fieldIds: ['x'] })).status).toBe(422);
  });

  it('fixes the rule of a field on a topic and gives it back to inheritance', async () => {
    const rulePath = `/v1/products/${PRODUCT}/topics/${TOPIC}/field-rules/${FIELD}`;
    const panelRule = `/api/products/${PRODUCT}/topics/${TOPIC}/field-rules/${FIELD}`;
    api.stub('PUT', rulePath, { status: 204 });
    api.stub('DELETE', rulePath, { status: 204 });
    expect((await mutate(jar, 'PUT', panelRule, { rule: 'REQUIRED' })).status).toBe(204);
    expect(callTo('PUT', rulePath)?.body).toEqual({ rule: 'REQUIRED' });
    expect((await mutate(jar, 'DELETE', panelRule)).status).toBe(204);
    expect(callTo('DELETE', rulePath)).toBeDefined();
    api.clearCalls();
    expect((await mutate(jar, 'PUT', panelRule, { rule: 'SOMETIMES' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the custom field values of a ticket (ADR-0118 §10)', () => {
  const path = `/v1/tickets/${TICKET}/custom-fields`;

  it('changes the values by key, null clearing one, and answers the values the ticket keeps', async () => {
    const values = { customFields: [{ fieldId: FIELD, key: 'platform', value: 'app', label: 'App móvil' }] };
    api.stub('PUT', path, { status: 200, body: values });
    const response = await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { platform: 'app', appVersion: null } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(values);
    expect(callTo('PUT', path)?.body).toEqual({ values: { platform: 'app', appVersion: null } });
  });

  // ADR-0118 §7: an agent corrects a value of site options with its value and its label.
  it('forwards a value of site options with its label', async () => {
    api.stub('PUT', path, { status: 200, body: { customFields: [] } });
    const values = { obra: { value: 'prj_456', label: 'Edificio Ñuñoa' } };
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values })).status).toBe(200);
    expect(callTo('PUT', path)?.body).toEqual({ values });
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { obra: { value: 'prj_456' } } })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { obra: { value: 'a', label: 'b', extra: 1 } } })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a MULTI_SELECT value as a list of options, or of values and labels for one of site options (Q8)', async () => {
    api.stub('PUT', path, { status: 200, body: { customFields: [] } });
    const values = { modules: ['planos', 'costos'], sites: [{ value: 'prj_1', label: 'Obra Las Condes' }] };
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values })).status).toBe(200);
    expect(callTo('PUT', path)?.body).toEqual({ values });
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { modules: [1] } })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { modules: Array.from({ length: 201 }, (_, i) => `o${i}`) } })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the keys a refusal names, and refuses a malformed body before the API', async () => {
    api.stub('PUT', path, { status: 422, code: 'CUSTOM_FIELD_INVALID', members: { customFieldErrors: [{ key: 'platform', reason: 'NOT_AN_OPTION' }] } });
    const refused = await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { platform: 'tv' } });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'CUSTOM_FIELD_INVALID', customFieldErrors: [{ key: 'platform', reason: 'NOT_AN_OPTION' }] } });
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { '1bad': 'x' } })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, { values: { platform: [{ value: 'a' }] } })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/custom-fields`, {})).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
