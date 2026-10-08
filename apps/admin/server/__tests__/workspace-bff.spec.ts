import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';

/**
 * The routes of the agent workspace (inbox, ticket, directory) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request,
 * pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are.
 */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: 240_000,
  env: {
    NUXT_SESSION_PASSWORD: 'a-test-password-of-at-least-32-characters-long',
    NUXT_SESSION_COOKIE_SECURE: 'true',
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  },
});

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const OTHER_PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const MESSAGE = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const AGENT = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const STATUS = '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the ticket list', () => {
  it('passes the filters, the sort and the cursor to GET /v1/tickets as the agent, and returns the page as it is', async () => {
    const page = { items: [{ id: TICKET, number: 'IBU-1' }], nextCursor: 'c2' };
    api.stub('GET', `/v1/tickets?productId=${PRODUCT}&assignee=me&sort=priority&priority=URGENT&discarded=true&limit=30`, { status: 200, body: page });
    const response = await send(jar, `/api/tickets?productId=${PRODUCT}&assignee=me&sort=priority&priority=URGENT&discarded=true&limit=30`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    expect(callTo('GET', `/v1/tickets?productId=${PRODUCT}&assignee=me&sort=priority&priority=URGENT&discarded=true&limit=30`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a malformed query with VALIDATION_FAILED before it reaches the API', async () => {
    const response = await send(jar, '/api/tickets?priority=URGENTE&surprise=1');
    expect(response.status).toBe(422);
    const body = (await response.json()) as { data: { code: string; errors: { pointer: string }[] } };
    expect(body.data.code).toBe('VALIDATION_FAILED');
    expect(body.data.errors.map((e) => e.pointer).sort()).toEqual(['/priority', '/surprise']);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the problem of the API, so the panel can pick the words by its code', async () => {
    api.stub('GET', '/v1/tickets', { status: 403, code: 'TICKET_LIST_NOT_ALLOWED' });
    const response = await send(jar, '/api/tickets');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_LIST_NOT_ALLOWED' } });
  });
});

describe('one ticket', () => {
  it('reads it from GET /v1/tickets/{id}', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}`, { status: 200, body: { id: TICKET, number: 'IBU-1', messages: [] } });
    const response = await send(jar, `/api/tickets/${TICKET}`);
    expect(await response.json()).toMatchObject({ id: TICKET, number: 'IBU-1' });
  });

  it('refuses an id that is not an id, without asking the API', async () => {
    const response = await send(jar, '/api/tickets/..%2Fadmin');
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('what an agent does to a ticket', () => {
  const cases = [
    ['adds an internal note', 'POST', `/api/tickets/${TICKET}/notes`, { body: 'Pedir logs' }, `/v1/tickets/${TICKET}/notes`, 201, { id: MESSAGE }],
    ['changes the priority', 'PUT', `/api/tickets/${TICKET}/priority`, { priority: 'HIGH' }, `/v1/tickets/${TICKET}/priority`, 204, undefined],
    ['changes the subject', 'PUT', `/api/tickets/${TICKET}/subject`, { subject: 'No puedo entrar' }, `/v1/tickets/${TICKET}/subject`, 204, undefined],
    ['clears the subject', 'PUT', `/api/tickets/${TICKET}/subject`, { subject: null }, `/v1/tickets/${TICKET}/subject`, 204, undefined],
    ['assigns the ticket', 'PUT', `/api/tickets/${TICKET}/assignee`, { agentId: AGENT }, `/v1/tickets/${TICKET}/assignee`, 200, { assigneeId: AGENT }],
    ['moves it to another status', 'POST', `/api/tickets/${TICKET}/transitions`, { statusId: STATUS }, `/v1/tickets/${TICKET}/transitions`, 200, { statusId: STATUS, statusCategory: 'OPEN' }],
    ['discards it', 'POST', `/api/tickets/${TICKET}/discard`, { reason: 'SPAM' }, `/v1/tickets/${TICKET}/discard`, 200, { reason: 'SPAM', discardedAt: '2026-10-08T12:00:00Z' }],
    ['restores it', 'POST', `/api/tickets/${TICKET}/restore`, undefined, `/v1/tickets/${TICKET}/restore`, 200, { statusId: STATUS, statusCategory: 'NEW' }],
    ['splits a message into a new ticket', 'POST', `/api/tickets/${TICKET}/messages/${MESSAGE}/split`, undefined, `/v1/tickets/${TICKET}/messages/${MESSAGE}/split`, 201, { id: TICKET, number: 'IBU-2' }],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    const apiMethod = method;
    api.stub(apiMethod, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200); // the BFF does not pass on 201 vs 200: the panel reads the body
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(apiMethod, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each(cases.filter(([, , , body]) => body !== undefined))('%s: refuses a body with a field it does not know, without asking the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, { ...body, extra: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a priority or a reason the API does not have', async () => {
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/priority`, { priority: 'MEGA' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/discard`, { reason: 'BORED' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refusal of the API with its code: the panel shows why a move is blocked', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/transitions`, { status: 409, code: 'TRANSITION_VALIDATION_FAILED' });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/transitions`, { statusId: STATUS });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'TRANSITION_VALIDATION_FAILED' } });
  });

  it('needs the CSRF header like every mutating route', async () => {
    const response = await send(jar, `/api/tickets/${TICKET}/priority`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ priority: 'HIGH' }) });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the products of the agent', () => {
  it('lists the products the agent has a role in, each once, by name', async () => {
    api.setMe({
      memberships: [
        { productId: OTHER_PRODUCT, role: 'AGENT' },
        { productId: PRODUCT, role: 'AGENT' },
        { productId: PRODUCT, role: 'PRODUCT_ADMIN' },
      ],
    });
    api.stub('GET', `/v1/products/${PRODUCT}`, { status: 200, body: { id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null } });
    api.stub('GET', `/v1/products/${OTHER_PRODUCT}`, { status: 200, body: { id: OTHER_PRODUCT, name: 'Alfa', prefix: 'ALF', active: true, customerIdentity: null } });
    const response = await send(jar, '/api/products');
    expect((await response.json()) as unknown).toEqual({
      items: [
        { id: OTHER_PRODUCT, name: 'Alfa', prefix: 'ALF', active: true, customerIdentity: null },
        { id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null },
      ],
    });
    expect(api.calls.filter((call) => call.path === `/v1/products/${PRODUCT}`)).toHaveLength(1);
  });

  it('refuses someone who is not an agent', async () => {
    api.setMe({ kind: 'CONTACT' });
    expect((await send(jar, '/api/products')).status).toBe(403);
  });

  it('lists nothing for an agent with no role in any product', async () => {
    expect((await (await send(jar, '/api/products')).json()) as unknown).toEqual({ items: [] });
  });
});

describe('the directory of a product', () => {
  const dir = `/v1/products/${PRODUCT}`;

  it('gathers statuses, topics, teams, agents and companies, following every cursor', async () => {
    const catalog = { productId: PRODUCT, defaultNewStatusId: STATUS, statuses: [{ id: STATUS, name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }] };
    api.stub('GET', `${dir}/statuses`, { status: 200, body: catalog });
    api.stub('GET', `${dir}/topics?limit=100`, { status: 200, body: { items: [{ id: 't1', name: 'Acceso', archived: false }], nextCursor: 'p2' } });
    api.stub('GET', `${dir}/topics?limit=100&cursor=p2`, { status: 200, body: { items: [{ id: 't2', name: 'Facturación', archived: true }], nextCursor: null } });
    api.stub('GET', `${dir}/teams?limit=100`, { status: 200, body: { items: [{ id: 'team1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [AGENT] }], nextCursor: null } });
    api.stub('GET', `${dir}/agents?limit=100`, { status: 200, body: { items: [{ id: AGENT, displayName: 'Ada Agent', active: true }], nextCursor: null } });
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [{ id: 'c1', name: 'Acme', domains: ['acme.test'] }], nextCursor: null } });
    const response = await send(jar, `/api/products/${PRODUCT}/directory`);
    expect(response.status).toBe(200);
    expect((await response.json()) as unknown).toEqual({
      defaultNewStatusId: STATUS,
      statuses: catalog.statuses,
      topics: [
        { id: 't1', name: 'Acceso', archived: false },
        { id: 't2', name: 'Facturación', archived: true },
      ],
      teams: [{ id: 'team1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [AGENT] }],
      agents: [{ id: AGENT, displayName: 'Ada Agent', active: true }],
      companies: [{ id: 'c1', name: 'Acme', domains: ['acme.test'] }],
    });
  });

  it('fails instead of serving half a directory when a list never ends', async () => {
    api.stub('GET', `${dir}/statuses`, { status: 200, body: { productId: PRODUCT, defaultNewStatusId: STATUS, statuses: [] } });
    const endless = { items: [], nextCursor: 'again' };
    api.stub('GET', `${dir}/topics?limit=100`, { status: 200, body: endless });
    api.stub('GET', `${dir}/topics?limit=100&cursor=again`, { status: 200, body: endless });
    api.stub('GET', `${dir}/teams?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/agents?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/products/${PRODUCT}/directory`);
    expect(response.status).toBe(500);
  });

  it('fails as a whole when one read fails, so no name is ever taken for another', async () => {
    api.stub('GET', `${dir}/statuses`, { status: 200, body: { productId: PRODUCT, defaultNewStatusId: STATUS, statuses: [] } });
    api.stub('GET', `${dir}/topics?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/teams?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/agents?limit=100`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/products/${PRODUCT}/directory`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
  });
});

describe('a version of the workflow', () => {
  it('reads it, because a ticket keeps the version it was created with', async () => {
    const version = { id: 'w1', number: 2, productId: PRODUCT, publishedAt: '2026-10-01T00:00:00Z', transitions: [] };
    api.stub('GET', `/v1/products/${PRODUCT}/workflow-versions/2`, { status: 200, body: version });
    const response = await send(jar, `/api/products/${PRODUCT}/workflow-versions/2`);
    expect(await response.json()).toEqual(version);
  });

  it('refuses a version number that is not a number', async () => {
    expect((await send(jar, `/api/products/${PRODUCT}/workflow-versions/latest`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('without a session', () => {
  it.each([
    ['GET', '/api/products'],
    ['GET', '/api/tickets'],
    ['GET', `/api/tickets/${TICKET}`],
    ['GET', `/api/products/${PRODUCT}/directory`],
    ['GET', `/api/products/${PRODUCT}/workflow-versions/1`],
    ['POST', `/api/tickets/${TICKET}/notes`],
    ['PUT', `/api/tickets/${TICKET}/priority`],
  ])('%s %s answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });
});
