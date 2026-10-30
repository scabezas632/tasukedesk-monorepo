import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The triage routes of the BFF (ADR-0018, SP-9) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, pass it
 * to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Who works the queue is the API's to decide (ADR-0051).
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

const TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const TEAM = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the triage queue', () => {
  it.each([
    ['the summary', '/api/triage', '/v1/triage', { member: true, pending: 3 }],
    ['a page of the queue', '/api/triage/tickets?limit=20&cursor=c1', '/v1/triage/tickets?limit=20&cursor=c1', { items: [{ id: TICKET, number: 'TRI-4' }], nextCursor: null }],
    ['a ticket of the queue', `/api/triage/tickets/${TICKET}`, `/v1/triage/tickets/${TICKET}`, { id: TICKET, number: 'TRI-4', version: 2 }],
    ['the products it can go to', '/api/triage/products', '/v1/triage/products', { items: [{ id: PRODUCT, name: 'iBuilder', prefix: 'IBU' }] }],
  ])('reads %s from the API as the agent, and returns it as it is', async (_label, path, apiPath, answer) => {
    api.stub('GET', apiPath, { status: 200, body: answer });
    const response = await send(jar, path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('GET', apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a query the queue does not have, and an id that is not one, without asking the API', async () => {
    expect((await send(jar, '/api/triage/tickets?productId=x')).status).toBe(422);
    expect((await send(jar, '/api/triage/tickets?limit=500')).status).toBe(422);
    expect((await send(jar, '/api/triage/tickets/TRI-4')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refusal of the API with its code, so the panel says why', async () => {
    api.stub('GET', '/v1/triage/tickets', { status: 403, code: 'TRIAGE_NOT_ALLOWED' });
    const response = await send(jar, '/api/triage/tickets');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'TRIAGE_NOT_ALLOWED' } });
  });
});

describe('what an agent who works triage changes', () => {
  const cases = [
    ['classifies a ticket', 'POST', `/api/triage/tickets/${TICKET}/classification`, { productId: PRODUCT, expectedVersion: 2 }, `/v1/triage/tickets/${TICKET}/classification`, 200, { id: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: TEAM, statusCategory: 'NEW' }],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each(cases)('%s: refuses a body with a field it does not know, without asking the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, { ...body, extra: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a product that is not an id, and needs the CSRF header', async () => {
    expect((await mutate(jar, 'POST', `/api/triage/tickets/${TICKET}/classification`, { productId: 'iBuilder' })).status).toBe(422);
    const noCsrf = await send(jar, `/api/triage/tickets/${TICKET}/classification`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ productId: PRODUCT }) });
    expect(noCsrf.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards TICKET_NOT_IN_TRIAGE when another agent classified it first', async () => {
    api.stub('POST', `/v1/triage/tickets/${TICKET}/classification`, { status: 409, code: 'TICKET_NOT_IN_TRIAGE' });
    const response = await mutate(jar, 'POST', `/api/triage/tickets/${TICKET}/classification`, { productId: PRODUCT });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_NOT_IN_TRIAGE' } });
  });
});
