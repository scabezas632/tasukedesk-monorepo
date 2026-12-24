import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the articles of Dojo (ADR-0170 §1, §9) as the panel meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a request, pass it to the
 * API through the SDK as the agent, and forward the answer or the Problem Details as they are; who may do what with which article is the API's to judge.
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
const ARTICLE = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const content = { title: 'Cambiar la clave', summary: 'Los pasos', text: '# Pasos', topicIds: [], language: 'es' };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});
const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the articles of Dojo (ADR-0170 §1)', () => {
  it('reads the list, an article, its versions and the topics of the product', async () => {
    const answers: Array<[string, string]> = [
      [`/api/knowledge/articles?productId=${PRODUCT}`, `/v1/knowledge/articles?productId=${PRODUCT}`],
      [`/api/knowledge/articles/${ARTICLE}`, `/v1/knowledge/articles/${ARTICLE}`],
      [`/api/knowledge/articles/${ARTICLE}/versions`, `/v1/knowledge/articles/${ARTICLE}/versions`],
      [`/api/knowledge/articles/${ARTICLE}/versions/2`, `/v1/knowledge/articles/${ARTICLE}/versions/2`],
      [`/api/knowledge/products/${PRODUCT}/topics`, `/v1/knowledge/products/${PRODUCT}/topics`],
    ];
    for (const [route, path] of answers) {
      api.stub('GET', path, { status: 200, body: { from: path } });
      const response = await send(jar, route);
      expect([route, response.status, await response.json()]).toEqual([route, 200, { from: path }]);
    }
  });

  it('creates a draft and saves it with the version the agent read', async () => {
    api.stub('POST', '/v1/knowledge/articles', { status: 201, body: { id: ARTICLE, version: 1 } });
    const created = await mutate(jar, 'POST', '/api/knowledge/articles', { ...content, productId: PRODUCT });
    expect([created.status, await created.json()]).toEqual([200, { id: ARTICLE, version: 1 }]);
    expect(callTo('POST', '/v1/knowledge/articles')?.body).toEqual({ ...content, productId: PRODUCT });
    api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/draft`, { status: 200, body: { version: 2 } });
    expect(await (await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/draft`, { ...content, expectedVersion: 1 })).json()).toEqual({ version: 2 });
    expect(callTo('PUT', `/v1/knowledge/articles/${ARTICLE}/draft`)?.body).toEqual({ ...content, expectedVersion: 1 });
  });

  it.each(['publish', 'archive', 'restore', 'discard-draft'])('asks the API to %s the version the agent read', async (action) => {
    api.stub('POST', `/v1/knowledge/articles/${ARTICLE}/${action}`, { status: 200, body: { version: 4 } });
    const response = await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/${action}`, { expectedVersion: 3 });
    expect([response.status, await response.json()]).toEqual([200, { version: 4 }]);
    expect(callTo('POST', `/v1/knowledge/articles/${ARTICLE}/${action}`)?.body).toEqual({ expectedVersion: 3 });
    expect((await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/${action}`, {})).status).toBe(422);
  });

  it('says that the agent is editing and that they left', async () => {
    const editors = { others: [{ agentId: PRODUCT, displayName: 'Ana' }] };
    api.stub('PUT', `/v1/knowledge/articles/${ARTICLE}/editing`, { status: 200, body: editors });
    api.stub('DELETE', `/v1/knowledge/articles/${ARTICLE}/editing`, { status: 204 });
    expect(await (await mutate(jar, 'PUT', `/api/knowledge/articles/${ARTICLE}/editing`)).json()).toEqual(editors);
    expect((await mutate(jar, 'DELETE', `/api/knowledge/articles/${ARTICLE}/editing`)).status).toBe(204);
  });

  it('refuses a shape it does not know before it reaches the API', async () => {
    for (const body of [{ ...content }, { ...content, productId: 'acme' }, { ...content, productId: PRODUCT, status: 'PUBLISHED' }, { ...content, productId: PRODUCT, language: 'fr' }]) {
      expect((await mutate(jar, 'POST', '/api/knowledge/articles', body)).status).toBe(422);
    }
    expect((await send(jar, '/api/knowledge/articles')).status).toBe(422);
    expect((await send(jar, '/api/knowledge/articles/clave')).status).toBe(422);
    expect((await send(jar, `/api/knowledge/articles/${ARTICLE}/versions/last`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['CONCURRENT_MODIFICATION', 409],
    ['INVALID_ARTICLE', 422],
    ['ARTICLE_NOT_ALLOWED', 403],
    ['ARTICLE_NOT_FOUND', 404],
  ])('forwards %s with its status and its field, so the panel can say why in words', async (code, status) => {
    api.stub('POST', `/v1/knowledge/articles/${ARTICLE}/publish`, { status, code, field: 'summary', reason: 'REQUIRED' });
    const response = await mutate(jar, 'POST', `/api/knowledge/articles/${ARTICLE}/publish`, { expectedVersion: 1 });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, field: 'summary', reason: 'REQUIRED' } });
  });
});
