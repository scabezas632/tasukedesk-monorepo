import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0173 §3: the routes of the components of Shirase. They pass the request through the SDK as the agent; who may change anything is the API's to say. */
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
const COMPONENT = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a08';
const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const visibility = { kind: 'SOME', widgets: [{ kind: 'PRODUCT', id: PRODUCT }] };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the components of Shirase', () => {
  it('answers the catalog as the API says it, and its refusals', async () => {
    const catalog = { groups: [], components: [], widgets: [] };
    api.stub('GET', '/v1/service-components', { status: 200, body: catalog });
    expect(await (await send(jar, '/api/service-components')).json()).toEqual(catalog);
    api.stub('GET', '/v1/service-components', { status: 403, code: 'SERVICE_CATALOG_NOT_ALLOWED' });
    const refused = await send(jar, '/api/service-components');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'SERVICE_CATALOG_NOT_ALLOWED' } });
  });

  it.each([
    ['POST', '/api/component-groups', '/v1/component-groups', { name: 'iBuilder' }, 201],
    ['PUT', `/api/component-groups/${GROUP}`, `/v1/component-groups/${GROUP}`, { name: 'iBuilder', visibility }, 204],
    ['PUT', '/api/component-groups/order', '/v1/component-groups/order', { groupIds: [GROUP] }, 204],
    ['DELETE', `/api/component-groups/${GROUP}`, `/v1/component-groups/${GROUP}`, undefined, 204],
    ['POST', '/api/service-components', '/v1/service-components', { name: 'Ingreso', description: 'La web', groupId: GROUP }, 201],
    ['PUT', `/api/service-components/${COMPONENT}`, `/v1/service-components/${COMPONENT}`, { name: 'Ingreso', groupId: null, visibility: { kind: 'ALL' } }, 204],
    ['PUT', '/api/service-components/order', '/v1/service-components/order', { groupId: null, componentIds: [COMPONENT] }, 204],
    ['DELETE', `/api/service-components/${COMPONENT}`, `/v1/service-components/${COMPONENT}`, undefined, 204],
  ] as const)('%s %s asks the API the same', async (method, route, path, body, status) => {
    api.stub(method, path, { status, ...(status === 201 ? { body: { id: GROUP } } : {}) });
    const answer = await mutate(jar, method, route, body);
    expect(answer.ok).toBe(true);
    expect(callTo(method, path)?.body ?? undefined).toEqual(body);
  });

  it('refuses a body that is not the shape of one, and an id that is not one, before asking the API', async () => {
    expect((await mutate(jar, 'POST', '/api/component-groups', { name: '', extra: true })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/service-components', { name: 'Ingreso', visibility: { kind: 'SOME', widgets: [{ kind: 'TEAM', id: PRODUCT }] } })).status).toBe(422);
    expect((await mutate(jar, 'DELETE', '/api/component-groups/nope', undefined)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});
