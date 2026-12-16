import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of «Asistentes de IA» (ADR-0103 §6) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a
 * request, pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Which clients exist, whether one can be
 * enabled and who may change the list is the API's to say.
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

const view = { clients: [], updatedAt: null, catalog: [{ client: 'slackbot', enabled: false, available: false, unavailableReason: 'SLACK_NOT_CONNECTED' }] };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the AI assistants of the organization', () => {
  it('reads the list and the catalog from the API as the agent, and returns them as they are', async () => {
    api.stub('GET', '/v1/mcp-clients', { status: 200, body: view });
    const response = await send(jar, '/api/mcp-clients');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(callTo('GET', '/v1/mcp-clients')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the whole list to the API and returns the new view', async () => {
    const after = { ...view, clients: [{ client: 'slackbot' }] };
    api.stub('PUT', '/v1/mcp-clients', { status: 200, body: after });
    const response = await mutate(jar, 'PUT', '/api/mcp-clients', { clients: [{ client: 'slackbot' }] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(after);
    const call = callTo('PUT', '/v1/mcp-clients');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual({ clients: [{ client: 'slackbot' }] });
  });

  it('passes the content permissions of each client to the API (ADR-0104 §7)', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 200, body: view });
    const body = { clients: [{ client: 'claude', conversation: true, internalNotes: false, escalationDialogue: true, ticketData: false }] };
    expect((await mutate(jar, 'PUT', '/api/mcp-clients', body)).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual(body);
  });

  it('passes the attachments permission of each client to the API (ADR-0157 §1)', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 200, body: view });
    const body = { clients: [{ client: 'claude', conversation: true, attachments: true }] };
    expect((await mutate(jar, 'PUT', '/api/mcp-clients', body)).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual(body);
  });

  it('passes the reply flag of each client to the API (ADR-0153 §5)', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 200, body: view });
    const body = { clients: [{ client: 'claude', conversation: false, reply: true }, { client: 'cursor', reply: false }] };
    expect((await mutate(jar, 'PUT', '/api/mcp-clients', body)).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual(body);
  });

  it('passes the four action groups of each client to the API (ADR-0156 §8)', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 200, body: view });
    const body = { clients: [{ client: 'claude', reply: true, editTicket: true, internalNote: false, escalate: true, linearIssue: true }] };
    expect((await mutate(jar, 'PUT', '/api/mcp-clients', body)).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual(body);
  });

  it('refuses an action group that is not a boolean before it reaches the API', async () => {
    expect((await mutate(jar, 'PUT', '/api/mcp-clients', { clients: [{ client: 'claude', escalate: 'yes' }] })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the 422 of the API for a reply flag on Slackbot: which clients may reply is the API\'s to say', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 422, code: 'MCP_REPLY_NOT_AVAILABLE' });
    const response = await mutate(jar, 'PUT', '/api/mcp-clients', { clients: [{ client: 'slackbot', reply: true }] });
    expect([response.status, await response.json()]).toMatchObject([422, { data: { code: 'MCP_REPLY_NOT_AVAILABLE' } }]);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual({ clients: [{ client: 'slackbot', reply: true }] });
  });

  it('leaves which clients exist to the API: an id it does not know yet still reaches it', async () => {
    api.stub('PUT', '/v1/mcp-clients', { status: 422, code: 'VALIDATION_FAILED' });
    const response = await mutate(jar, 'PUT', '/api/mcp-clients', { clients: [{ client: 'claude' }] });
    expect(response.status).toBe(422);
    expect(callTo('PUT', '/v1/mcp-clients')?.body).toEqual({ clients: [{ client: 'claude' }] });
  });

  it.each([
    ['no list', {}],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['a client id that is not one', { clients: [{ client: 'Slack Bot' }] }],
    ['a content permission that is not a flag', { clients: [{ client: 'slackbot', conversation: 'yes' }] }],
    ['a content kind that does not exist', { clients: [{ client: 'slackbot', ticketNotes: true }] }],
    ['a reply flag that is not a boolean', { clients: [{ client: 'claude', reply: 'yes' }] }],
    ['an action ADR-0153 does not have', { clients: [{ client: 'claude', close: true }] }],
    ['a field it does not know', { clients: [], tenantId: 'acme' }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'PUT', '/api/mcp-clients', body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'SLACK_NOT_CONNECTED'],
    [403, 'INSUFFICIENT_ROLE'],
  ])('forwards a %i %s of the API with its status and code', async (status, code) => {
    api.stub('PUT', '/v1/mcp-clients', { status, code });
    const response = await mutate(jar, 'PUT', '/api/mcp-clients', { clients: [{ client: 'slackbot' }] });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OFF = { conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false };

describe('the MCP content delegation of the organization (ADR-0104 §7)', () => {
  it('reads and sets the flag through the API as the agent', async () => {
    api.stub('GET', '/v1/mcp-content-delegation', { status: 200, body: { productAdminsMayConfigure: false, updatedAt: null } });
    expect(await (await send(jar, '/api/mcp-content-delegation')).json()).toEqual({ productAdminsMayConfigure: false, updatedAt: null });

    api.stub('PUT', '/v1/mcp-content-delegation', { status: 200, body: { productAdminsMayConfigure: true, updatedAt: '2026-11-25T10:00:00.000Z' } });
    const response = await mutate(jar, 'PUT', '/api/mcp-content-delegation', { productAdminsMayConfigure: true });
    expect([response.status, await response.json()]).toEqual([200, { productAdminsMayConfigure: true, updatedAt: '2026-11-25T10:00:00.000Z' }]);
    expect(callTo('PUT', '/v1/mcp-content-delegation')?.body).toEqual({ productAdminsMayConfigure: true });
  });

  it.each([
    ['no flag', {}],
    ['a flag that is not a boolean', { productAdminsMayConfigure: 'yes' }],
    ['a field it does not know', { productAdminsMayConfigure: true, productId: PRODUCT }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', '/api/mcp-content-delegation', body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the MCP content switches of a product (ADR-0104 §7)', () => {
  it('reads and sets the four switches through the API as the agent, answering 204 to a change', async () => {
    api.stub('GET', `/v1/products/${PRODUCT}/mcp-content`, { status: 200, body: { ...OFF, mayConfigure: true } });
    expect(await (await send(jar, `/api/products/${PRODUCT}/mcp-content`)).json()).toEqual({ ...OFF, mayConfigure: true });

    api.stub('PUT', `/v1/products/${PRODUCT}/mcp-content`, { status: 204 });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-content`, { ...OFF, internalNotes: true });
    expect(response.status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/mcp-content`)?.body).toEqual({ ...OFF, internalNotes: true });
  });

  it('forwards a 403 of the API: who may change them is the API\'s to say', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/mcp-content`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-content`, OFF);
    expect([response.status, await response.json()]).toMatchObject([403, { data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } }]);
  });

  it.each([
    ['a missing kind', { conversation: true }],
    ['the four kinds of before ADR-0157, without attachments', { conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true }],
    ['attachments that is not a boolean', { ...OFF, attachments: 'yes' }],
    ['a switch that is not a boolean', { ...OFF, ticketData: 'yes' }],
    ['a field it does not know', { ...OFF, mayConfigure: true }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-content`, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a product id that is not one before it reaches the API', async () => {
    expect((await send(jar, '/api/products/not-an-id/mcp-content')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the MCP actions delegation of the organization (ADR-0153 §5)', () => {
  it('reads and sets the flag through the API as the agent', async () => {
    api.stub('GET', '/v1/mcp-actions-delegation', { status: 200, body: { productAdminsMayConfigure: false, updatedAt: null } });
    expect(await (await send(jar, '/api/mcp-actions-delegation')).json()).toEqual({ productAdminsMayConfigure: false, updatedAt: null });

    api.stub('PUT', '/v1/mcp-actions-delegation', { status: 200, body: { productAdminsMayConfigure: true, updatedAt: '2026-12-15T10:00:00.000Z' } });
    const response = await mutate(jar, 'PUT', '/api/mcp-actions-delegation', { productAdminsMayConfigure: true });
    expect([response.status, await response.json()]).toEqual([200, { productAdminsMayConfigure: true, updatedAt: '2026-12-15T10:00:00.000Z' }]);
    expect(callTo('PUT', '/v1/mcp-actions-delegation')?.body).toEqual({ productAdminsMayConfigure: true });
    expect(callTo('PUT', '/v1/mcp-actions-delegation')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards a 403 of the API: who may delegate is the API\'s to say', async () => {
    api.stub('PUT', '/v1/mcp-actions-delegation', { status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await mutate(jar, 'PUT', '/api/mcp-actions-delegation', { productAdminsMayConfigure: true });
    expect([response.status, await response.json()]).toMatchObject([403, { data: { code: 'INSUFFICIENT_ROLE' } }]);
  });

  it.each([
    ['no flag', {}],
    ['a flag that is not a boolean', { productAdminsMayConfigure: 'yes' }],
    ['a field it does not know', { productAdminsMayConfigure: true, productId: PRODUCT }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', '/api/mcp-actions-delegation', body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the reply limit of the organization (ADR-0153 §7)', () => {
  it('reads and sets the limit through the API as the agent', async () => {
    api.stub('GET', '/v1/mcp-reply-limit', { status: 200, body: { perHour: 20, updatedAt: null } });
    expect(await (await send(jar, '/api/mcp-reply-limit')).json()).toEqual({ perHour: 20, updatedAt: null });

    api.stub('PUT', '/v1/mcp-reply-limit', { status: 200, body: { perHour: 35, updatedAt: '2026-12-15T10:00:00.000Z' } });
    const response = await mutate(jar, 'PUT', '/api/mcp-reply-limit', { perHour: 35 });
    expect([response.status, await response.json()]).toEqual([200, { perHour: 35, updatedAt: '2026-12-15T10:00:00.000Z' }]);
    expect(callTo('PUT', '/v1/mcp-reply-limit')?.body).toEqual({ perHour: 35 });
  });

  it.each([1, 100])('passes the bound %i to the API', async (perHour) => {
    api.stub('PUT', '/v1/mcp-reply-limit', { status: 200, body: { perHour, updatedAt: null } });
    expect((await mutate(jar, 'PUT', '/api/mcp-reply-limit', { perHour })).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-reply-limit')?.body).toEqual({ perHour });
  });

  it.each([
    ['no limit', {}],
    ['zero', { perHour: 0 }],
    ['more than 100', { perHour: 101 }],
    ['a fraction', { perHour: 2.5 }],
    ['a number as text', { perHour: '20' }],
    ['a field it does not know', { perHour: 20, perDay: 5 }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', '/api/mcp-reply-limit', body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the action limit of the organization (ADR-0156 §10)', () => {
  it('reads and sets the limit through the API as the agent', async () => {
    api.stub('GET', '/v1/mcp-action-limit', { status: 200, body: { perHour: 60, updatedAt: null } });
    expect(await (await send(jar, '/api/mcp-action-limit')).json()).toEqual({ perHour: 60, updatedAt: null });

    api.stub('PUT', '/v1/mcp-action-limit', { status: 200, body: { perHour: 120, updatedAt: '2026-12-16T10:00:00.000Z' } });
    const response = await mutate(jar, 'PUT', '/api/mcp-action-limit', { perHour: 120 });
    expect([response.status, await response.json()]).toEqual([200, { perHour: 120, updatedAt: '2026-12-16T10:00:00.000Z' }]);
    expect(callTo('PUT', '/v1/mcp-action-limit')?.body).toEqual({ perHour: 120 });
    expect(callTo('PUT', '/v1/mcp-action-limit')?.headers.authorization).toMatch(/^Bearer /);
  });

  it.each([1, 500])('passes the bound %i to the API', async (perHour) => {
    api.stub('PUT', '/v1/mcp-action-limit', { status: 200, body: { perHour, updatedAt: null } });
    expect((await mutate(jar, 'PUT', '/api/mcp-action-limit', { perHour })).status).toBe(200);
    expect(callTo('PUT', '/v1/mcp-action-limit')?.body).toEqual({ perHour });
  });

  it.each([
    ['no limit', {}],
    ['zero', { perHour: 0 }],
    ['more than 500', { perHour: 501 }],
    ['a fraction', { perHour: 2.5 }],
    ['a number as text', { perHour: '60' }],
    ['a field it does not know', { perHour: 60, perDay: 5 }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', '/api/mcp-action-limit', body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the MCP actions of a product (ADR-0153 §5)', () => {
  it('passes the four action groups of the product switches to the API (ADR-0156 §8), and refuses one that is not a boolean', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/mcp-actions`, { status: 204 });
    const body = { reply: false, editTicket: true, internalNote: true, escalate: false, linearIssue: true };
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-actions`, body)).status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/mcp-actions`)?.body).toEqual(body);
    api.clearCalls();
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-actions`, { reply: false, editTicket: 'yes' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('reads and sets the reply switch through the API as the agent, answering 204 to a change', async () => {
    api.stub('GET', `/v1/products/${PRODUCT}/mcp-actions`, { status: 200, body: { reply: false, mayConfigure: true } });
    expect(await (await send(jar, `/api/products/${PRODUCT}/mcp-actions`)).json()).toEqual({ reply: false, mayConfigure: true });

    api.stub('PUT', `/v1/products/${PRODUCT}/mcp-actions`, { status: 204 });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-actions`, { reply: true });
    expect(response.status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/mcp-actions`)?.body).toEqual({ reply: true });
  });

  it('forwards a 403 of the API: who may change it is the API\'s to say', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/mcp-actions`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-actions`, { reply: true });
    expect([response.status, await response.json()]).toMatchObject([403, { data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } }]);
  });

  it.each([
    ['no switch', {}],
    ['a switch that is not a boolean', { reply: 'yes' }],
    ['a field it does not know', { reply: true, mayConfigure: true }],
    ['a content kind', { reply: true, conversation: true }],
  ])('refuses %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/mcp-actions`, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a product id that is not one before it reaches the API', async () => {
    expect((await send(jar, '/api/products/not-an-id/mcp-actions')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('without a session', () => {
  it.each([
    ['GET', '/api/mcp-clients'],
    ['PUT', '/api/mcp-clients'],
    ['GET', '/api/mcp-content-delegation'],
    ['PUT', '/api/mcp-content-delegation'],
    ['GET', `/api/products/${PRODUCT}/mcp-content`],
    ['PUT', `/api/products/${PRODUCT}/mcp-content`],
    ['GET', '/api/mcp-actions-delegation'],
    ['PUT', '/api/mcp-actions-delegation'],
    ['GET', '/api/mcp-reply-limit'],
    ['PUT', '/api/mcp-reply-limit'],
    ['GET', `/api/products/${PRODUCT}/mcp-actions`],
    ['PUT', `/api/products/${PRODUCT}/mcp-actions`],
  ])('%s %s answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });
});
