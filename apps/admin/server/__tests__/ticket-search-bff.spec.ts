import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of ticket text search (ADR-0082 §2, §5) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, ask the
 * API through the SDK as the agent, and forward the answer or the Problem Details as they are. The text of a search may hold personal data: it only ever travels in the body of a
 * POST, and a refusal never repeats it. Who may choose the engine, and whether Atlas Search exists, is the API's to say.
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
const TEAM = '2c0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const SEARCH = 'jane.secret refund';
const page = { items: [], nextCursor: 'c2', degraded: true, truncated: false };
const view = { engine: 'atlas', atlas: { available: true, status: 'building' } };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('a search of tickets', () => {
  it('sends the text in the body of the API search, with the filters, as the agent, and returns the page as it is', async () => {
    api.stub('POST', '/v1/tickets/search', { status: 200, body: page });
    const body = {
      q: SEARCH,
      productId: PRODUCT,
      ownerTeamId: [TEAM],
      statusCategory: ['NEW', 'OPEN'],
      assignee: ['me', 'unassigned'],
      priority: ['HIGH'],
      topicId: [TEAM],
      topicScope: 'subtree',
      discarded: false,
      breached: true,
      cursor: 'c1',
      pageSize: 25,
    };
    const response = await mutate(jar, 'POST', '/api/tickets/search', body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    const call = callTo('POST', '/v1/tickets/search');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
    expect(api.calls.every((recorded) => !recorded.path.includes('secret'))).toBe(true);
  });

  it('sends the text trimmed and in NFC, as the API counts it', async () => {
    api.stub('POST', '/v1/tickets/search', { status: 200, body: page });
    await mutate(jar, 'POST', '/api/tickets/search', { q: '  Facturación ' });
    expect(callTo('POST', '/v1/tickets/search')?.body).toEqual({ q: 'Facturación' });
  });

  it.each([
    ['no text', {}],
    ['a text of spaces only', { q: '   ' }],
    ['a text of two characters', { q: 'ab' }],
    ['a text over 200 characters', { q: `${SEARCH}${'x'.repeat(200)}` }],
    ['a product that is not an id', { q: SEARCH, productId: 'acme' }],
    ['a priority it does not know', { q: SEARCH, priority: ['SOON'] }],
    ['a flag that is a word, not a boolean', { q: SEARCH, breached: 'true' }],
    ['a page over 50', { q: SEARCH, pageSize: 51 }],
    ['an order: a search is by relevance', { q: SEARCH, sort: 'newest' }],
    ['a field it does not know', { q: SEARCH, email: SEARCH }],
  ])('refuses %s before it reaches the API, without repeating the text', async (_label, body) => {
    const response = await mutate(jar, 'POST', '/api/tickets/search', body);
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(text).not.toContain('secret');
    expect(api.calls).toHaveLength(0);
  });

  it('is not a GET: a search through an address is not a route', async () => {
    const response = await send(jar, `/api/tickets/search?q=${encodeURIComponent(SEARCH)}`);
    expect(response.status).not.toBe(200);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of the API with its status and code, without the text', async () => {
    api.stub('POST', '/v1/tickets/search', { status: 422, code: 'INVALID_SEARCH_TEXT' });
    const response = await mutate(jar, 'POST', '/api/tickets/search', { q: SEARCH, cursor: 'bad' });
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ data: { code: 'INVALID_SEARCH_TEXT' } });
    expect(text).not.toContain('secret');
  });
});

describe('the engine of ticket search', () => {
  it('reads the choice and the state of Atlas Search from the API as the agent, and returns it as it is', async () => {
    api.stub('GET', '/v1/ticket-search/engine', { status: 200, body: view });
    const response = await send(jar, '/api/ticket-search/engine');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(callTo('GET', '/v1/ticket-search/engine')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the chosen engine to the API and returns the new view', async () => {
    api.stub('PUT', '/v1/ticket-search/engine', { status: 200, body: view });
    const response = await mutate(jar, 'PUT', '/api/ticket-search/engine', { engine: 'atlas' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    const call = callTo('PUT', '/v1/ticket-search/engine');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual({ engine: 'atlas' });
  });

  it.each([
    ['no engine', {}],
    ['an engine it does not know', { engine: 'elastic' }],
    ['a field it does not know', { engine: 'text', tenantId: PRODUCT }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'PUT', '/api/ticket-search/engine', body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'SEARCH_ENGINE_UNAVAILABLE'],
    [403, 'INSUFFICIENT_ROLE'],
  ])('forwards a %i %s of the API with its status and code', async (status, code) => {
    api.stub('PUT', '/v1/ticket-search/engine', { status, code });
    const response = await mutate(jar, 'PUT', '/api/ticket-search/engine', { engine: 'atlas' });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('without a session', () => {
  it.each([
    ['POST', '/api/tickets/search'],
    ['GET', '/api/ticket-search/engine'],
    ['PUT', '/api/ticket-search/engine'],
  ])('%s %s answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a search without the CSRF header, asking nothing of the API', async () => {
    const response = await send(jar, '/api/tickets/search', { method: 'POST', headers: { origin: panelOrigin(), 'content-type': 'application/json' }, body: JSON.stringify({ q: SEARCH }) });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});
