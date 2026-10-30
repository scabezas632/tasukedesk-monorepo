import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The route that styles one arrow of the workflow canvas (ADR-0094) as the panel meets it: the built Nuxt server against a stand-in for the API. It validates the SHAPE of the request (ids,
 * the closed lists of shapes and anchors, no other key), passes it to the API as the agent and forwards the answer or the Problem Details as they are.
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
const FROM = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const TO = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const path = `/products/${PRODUCT}/workflow-canvas/edges/${FROM}/${TO}`;
const style = { shape: 'straight', fromAnchor: 'right-end', toAnchor: null };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

describe('styling one arrow of the workflow canvas (ADR-0094)', () => {
  it('passes the style to the API as the agent and answers 204', async () => {
    api.stub('PUT', `/v1${path}`, { status: 204 });
    const response = await mutate(jar, 'PUT', `/api${path}`, style);
    expect(response.status).toBe(204);
    const call = api.calls.find((recorded) => recorded.method === 'PUT' && recorded.path === `/v1${path}`);
    expect(call?.body).toEqual(style);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
  });

  it('accepts a style with both anchors left out (automatic)', async () => {
    api.stub('PUT', `/v1${path}`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api${path}`, { shape: 'curved' })).status).toBe(204);
  });

  it.each([
    ['an unknown shape', { ...style, shape: 'wavy' }],
    ['no shape', { fromAnchor: null }],
    ['an unknown anchor', { ...style, toAnchor: 'middle' }],
    ['a key it does not know', { ...style, label: 'x' }],
  ])('refuses a style with %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'PUT', `/api${path}`, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['product', `/products/acme/workflow-canvas/edges/${FROM}/${TO}`],
    ['origin', `/products/${PRODUCT}/workflow-canvas/edges/nuevo/${TO}`],
    ['target', `/products/${PRODUCT}/workflow-canvas/edges/${FROM}/cerrado`],
  ])('refuses a %s that is not an id', async (_label, wrong) => {
    expect((await mutate(jar, 'PUT', `/api${wrong}`, style)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 403],
    ['STATUS_NOT_FOUND', 404],
    ['INVALID_WORKFLOW_DATA', 422],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status) => {
    api.stub('PUT', `/v1${path}`, { status, code });
    const response = await mutate(jar, 'PUT', `/api${path}`, style);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it('answers 401 without a session and asks nothing of the API', async () => {
    const response = await fetch(`/api${path}`, {
      method: 'PUT',
      headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify(style),
    });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });
});
