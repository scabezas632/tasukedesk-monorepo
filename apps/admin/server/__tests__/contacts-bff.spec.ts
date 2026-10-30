import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the contacts directory (ADR-0057) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, ask the API through
 * the SDK as the agent, and forward the answer or the Problem Details as they are. Which contacts an agent sees, and whether with their e-mail, is the API's to decide. The text of a search
 * is personal data: it only ever travels in the body of a POST, and a refusal never repeats it.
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
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const CONTACT = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const SEARCH = 'jane.secret@customers.example.test';
const page = { items: [{ id: CONTACT, displayName: 'Jane Customer', email: 'jane@acme.test', companyId: COMPANY, companyName: 'Acme' }], nextCursor: 'c2' };
const withoutEmail = { items: [{ id: CONTACT, displayName: 'Jane Customer', companyId: null, companyName: null }], nextCursor: null };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the list of contacts', () => {
  it('reads a page from the API as the agent, with the filters and the cursor, and returns it as it is', async () => {
    const apiPath = `/v1/contacts?productId=${PRODUCT}&companyId=${COMPANY}&limit=30&cursor=c1`;
    api.stub('GET', apiPath, { status: 200, body: page });
    const response = await send(jar, `/api/contacts?productId=${PRODUCT}&companyId=${COMPANY}&limit=30&cursor=c1`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    expect(callTo('GET', apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes on a contact without its e-mail as it came: the field is not there, not empty', async () => {
    api.stub('GET', '/v1/contacts', { status: 200, body: withoutEmail });
    const response = await send(jar, '/api/contacts');
    const body = (await response.json()) as typeof withoutEmail;
    expect(body).toEqual(withoutEmail);
    expect(Object.keys(body.items[0] ?? {})).not.toContain('email');
  });

  it.each([
    ['a text to search: it never travels in an address', `?q=${encodeURIComponent(SEARCH)}`],
    ['a product that is not an id', '?productId=acme'],
    ['a company that is not an id', '?companyId=acme'],
    ['a limit over 100', '?limit=101'],
    ['an empty cursor', '?cursor='],
    ['a parameter it does not know', '?sort=newest'],
  ])('refuses %s before it reaches the API, without repeating it', async (_label, query) => {
    const response = await send(jar, `/api/contacts${query}`);
    expect(response.status).toBe(422);
    const answer = (await response.json()) as { data: unknown };
    expect(answer).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(JSON.stringify(answer.data)).not.toContain('secret'); // the problem never repeats it (the frame of the error names the address the browser itself asked for)
    expect(api.calls).toHaveLength(0);
  });
});

describe('a search of contacts', () => {
  it('sends the text in the body of the API search, with the filters, as the agent, and returns the page as it is', async () => {
    api.stub('POST', '/v1/contacts/search', { status: 200, body: page });
    const body = { q: SEARCH, productId: PRODUCT, companyId: COMPANY, limit: 30, cursor: 'c1' };
    const response = await mutate(jar, 'POST', '/api/contacts/search', body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    const call = callTo('POST', '/v1/contacts/search');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
    expect(api.calls.every((recorded) => !recorded.path.includes('secret'))).toBe(true);
  });

  it('sends the text trimmed and in NFC, as the API compares it', async () => {
    api.stub('POST', '/v1/contacts/search', { status: 200, body: withoutEmail });
    await mutate(jar, 'POST', '/api/contacts/search', { q: '  José ' });
    expect(callTo('POST', '/v1/contacts/search')?.body).toEqual({ q: 'José' });
  });

  it.each([
    ['no text', {}],
    ['a text of spaces only', { q: '   ' }],
    ['a text over 100 characters', { q: `${SEARCH}${'x'.repeat(100)}` }],
    ['a product that is not an id', { q: SEARCH, productId: 'acme' }],
    ['a company that is not an id', { q: SEARCH, companyId: 'acme' }],
    ['a field it does not know', { q: SEARCH, email: SEARCH }],
  ])('refuses %s before it reaches the API, without repeating the text', async (_label, body) => {
    const response = await mutate(jar, 'POST', '/api/contacts/search', body);
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(text).not.toContain('secret');
    expect(api.calls).toHaveLength(0);
  });

  it('is not a GET: a search through an address is not a route', async () => {
    const response = await send(jar, `/api/contacts/search?q=${encodeURIComponent(SEARCH)}`);
    expect(response.status).not.toBe(200);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of the API with its status and code, without the text', async () => {
    api.stub('POST', '/v1/contacts/search', { status: 422, code: 'INVALID_LIST_QUERY' });
    const response = await mutate(jar, 'POST', '/api/contacts/search', { q: SEARCH, cursor: 'bad' });
    expect(response.status).toBe(422);
    const text = await response.text();
    expect(JSON.parse(text)).toMatchObject({ data: { code: 'INVALID_LIST_QUERY' } });
    expect(text).not.toContain('secret');
  });
});

describe('one contact', () => {
  it('reads it from the API as the agent and returns it as it is', async () => {
    const contact = page.items[0];
    api.stub('GET', `/v1/contacts/${CONTACT}`, { status: 200, body: contact });
    const response = await send(jar, `/api/contacts/${CONTACT}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(contact);
    expect(callTo('GET', `/v1/contacts/${CONTACT}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards CONTACT_NOT_FOUND with its status, so the panel can say it in words', async () => {
    api.stub('GET', `/v1/contacts/${CONTACT}`, { status: 404, code: 'CONTACT_NOT_FOUND' });
    const response = await send(jar, `/api/contacts/${CONTACT}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'CONTACT_NOT_FOUND' } });
  });

  it('refuses a contact that is not an id before it reaches the API', async () => {
    const response = await send(jar, '/api/contacts/jane');
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('without a session', () => {
  it.each([
    ['GET', '/api/contacts'],
    ['POST', '/api/contacts/search'],
    ['GET', `/api/contacts/${CONTACT}`],
  ])('%s %s answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a search without the CSRF header, asking nothing of the API', async () => {
    const response = await send(jar, '/api/contacts/search', { method: 'POST', headers: { origin: panelOrigin(), 'content-type': 'application/json' }, body: JSON.stringify({ q: SEARCH }) });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});
