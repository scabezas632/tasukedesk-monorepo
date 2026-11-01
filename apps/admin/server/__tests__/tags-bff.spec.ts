import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the tags (ADR-0091 §8) as the panel meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, pass it to the API through
 * the SDK as the agent, and forward the answer or the Problem Details as they are; a unique name, an active tag, the caps and who may change them are the API's to judge.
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
const TAG = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const OTHER_TAG = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const TICKET = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a0a';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the tag catalog of a product (ADR-0091 §1)', () => {
  it('adds a tag with the same request as the agent, and answers its id', async () => {
    api.stub('POST', `/v1/products/${PRODUCT}/tags`, { status: 201, body: { id: TAG } });
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/tags`, { name: 'Riesgo de churn', color: 'red' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: TAG });
    expect(callTo('POST', `/v1/products/${PRODUCT}/tags`)?.body).toEqual({ name: 'Riesgo de churn', color: 'red' });
  });

  it('forwards a taken name as the API refuses it, so the panel can offer to restore the archived tag', async () => {
    api.stub('POST', `/v1/products/${PRODUCT}/tags`, { status: 409, code: 'TAG_NAME_TAKEN' });
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/tags`, { name: 'Churn' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'TAG_NAME_TAKEN' } });
  });

  it('renames, recolors, archives and restores a tag, answering 204', async () => {
    for (const [method, path] of [['PUT', 'name'], ['PUT', 'color'], ['POST', 'archive'], ['POST', 'restore']] as const) api.stub(method, `/v1/tags/${TAG}/${path}`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/tags/${TAG}/name`, { name: 'VIP' })).status).toBe(204);
    expect((await mutate(jar, 'PUT', `/api/tags/${TAG}/color`, { color: null })).status).toBe(204);
    expect((await mutate(jar, 'POST', `/api/tags/${TAG}/archive`)).status).toBe(204);
    expect((await mutate(jar, 'POST', `/api/tags/${TAG}/restore`)).status).toBe(204);
    expect(callTo('PUT', `/v1/tags/${TAG}/name`)?.body).toEqual({ name: 'VIP' });
    expect(callTo('PUT', `/v1/tags/${TAG}/color`)?.body).toEqual({ color: null });
  });

  it.each([
    ['a field it does not know', { name: 'VIP', productId: PRODUCT }],
    ['a name longer than 50 characters', { name: 'a'.repeat(51) }],
    ['a color outside the palette', { name: 'VIP', color: 'black' }],
  ])('refuses a tag with %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/tags`, body);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the tags of a ticket and of a company (ADR-0091 §2, §3)', () => {
  it('changes the tags of a ticket by the ids to add and to remove, and answers the set it has', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/tags`, { status: 200, body: { tagIds: [TAG] } });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/tags`, { add: [TAG], remove: [OTHER_TAG] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ tagIds: [TAG] });
    expect(callTo('POST', `/v1/tickets/${TICKET}/tags`)?.body).toEqual({ add: [TAG], remove: [OTHER_TAG] });
  });

  it('sets the whole set of tags of a company in a product, and reads the sets of a company in every product of the agent', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/company-tags/${COMPANY}`, { status: 200, body: { tagIds: [TAG] } });
    const byProduct = { items: [{ productId: PRODUCT, productName: 'Portal de obras', tagIds: [TAG] }] };
    api.stub('GET', `/v1/companies/${COMPANY}/tags`, { status: 200, body: byProduct });
    const set = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/company-tags/${COMPANY}`, { tagIds: [TAG] });
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ tagIds: [TAG] });
    expect(callTo('PUT', `/v1/products/${PRODUCT}/company-tags/${COMPANY}`)?.body).toEqual({ tagIds: [TAG] });
    const read = await send(jar, `/api/companies/${COMPANY}/tags`);
    expect(read.status).toBe(200);
    expect(await read.json()).toEqual(byProduct);
  });

  it('refuses a change of a ticket that does not say both lists before it reaches the API', async () => {
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/tags`, { add: [TAG] });
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
