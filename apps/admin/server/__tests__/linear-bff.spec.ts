import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the Linear pages (ADR-0124) as a browser meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a request, pass
 * it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Who may connect, link or create an issue is the API's to say.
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

const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const connection = { workspace: { id: 'w1', name: 'Acme', urlKey: 'acme' }, status: 'CONNECTED', connectedAt: '2026-11-26T12:00:00.000Z', connectedBy: null };
const link = {
  teamId: TEAM,
  projectId: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: true },
  statusesFromLinear: [{ linearStateId: 'state-done', statusId: OPEN }],
  statusesToLinear: [{ statusId: OPEN, linearStateId: 'state-done' }],
};

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe("the organization's Linear connection", () => {
  it('reads the connection, starts an attempt and finishes it with what Linear sent back, as the agent', async () => {
    api.stub('GET', '/v1/integrations/linear/connection', { status: 200, body: { configured: true, connection } });
    expect(await (await send(jar, '/api/integrations/linear/connection')).json()).toEqual({ configured: true, connection });
    expect(callTo('GET', '/v1/integrations/linear/connection')?.headers.authorization).toMatch(/^Bearer /);

    api.stub('POST', '/v1/integrations/linear/connection-attempts', { status: 201, body: { authorizationUrl: 'https://linear.app/oauth/authorize?state=s', expiresAt: '2026-11-26T12:10:00.000Z' } });
    const started = await mutate(jar, 'POST', '/api/integrations/linear/connection-attempts', {});
    expect(await started.json()).toEqual({ authorizationUrl: 'https://linear.app/oauth/authorize?state=s', expiresAt: '2026-11-26T12:10:00.000Z' });

    api.stub('POST', '/v1/integrations/linear/connection', { status: 200, body: connection });
    const completed = await mutate(jar, 'POST', '/api/integrations/linear/connection', { state: 's', code: 'c' });
    expect([completed.status, await completed.json()]).toEqual([200, connection]);
    expect(callTo('POST', '/v1/integrations/linear/connection')?.body).toEqual({ state: 's', code: 'c' });
  });

  it.each([
    ['no code', { state: 's' }],
    ['a code that is not text', { state: 's', code: 7 }],
    ['a field it does not know', { state: 's', code: 'c', token: 'x' }],
  ])('refuses a callback with %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', '/api/integrations/linear/connection', body);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('disconnects with a 204, and forwards why an attempt cannot start', async () => {
    api.stub('DELETE', '/v1/integrations/linear/connection', { status: 204 });
    expect((await mutate(jar, 'DELETE', '/api/integrations/linear/connection')).status).toBe(204);

    api.stub('POST', '/v1/integrations/linear/connection-attempts', { status: 409, code: 'LINEAR_NOT_CONFIGURED' });
    const refused = await mutate(jar, 'POST', '/api/integrations/linear/connection-attempts', {});
    expect([refused.status, await refused.json()]).toMatchObject([409, { data: { code: 'LINEAR_NOT_CONFIGURED' } }]);
  });

  it('reads the linked products of the organization', async () => {
    const items = [{ productId: PRODUCT, team: { id: TEAM, name: 'Infra', key: 'INF' }, project: null, commentMode: 'INTERNAL_NOTE', workspaceMismatch: false }];
    api.stub('GET', '/v1/integrations/linear/product-links', { status: 200, body: { items } });
    expect(await (await send(jar, '/api/integrations/linear/product-links')).json()).toEqual({ items });
  });
});

describe('the lookups of the workspace', () => {
  it("reads the teams, and a team's projects and states", async () => {
    api.stub('GET', '/v1/integrations/linear/teams', { status: 200, body: { teams: [{ id: TEAM, name: 'Infra', key: 'INF' }] } });
    api.stub('GET', `/v1/integrations/linear/teams/${TEAM}/projects`, { status: 200, body: { projects: [] } });
    api.stub('GET', `/v1/integrations/linear/teams/${TEAM}/states`, { status: 200, body: { states: [] } });
    expect(await (await send(jar, '/api/integrations/linear/teams')).json()).toEqual({ teams: [{ id: TEAM, name: 'Infra', key: 'INF' }] });
    expect(await (await send(jar, `/api/integrations/linear/teams/${TEAM}/projects`)).json()).toEqual({ projects: [] });
    expect(await (await send(jar, `/api/integrations/linear/teams/${TEAM}/states`)).json()).toEqual({ states: [] });
  });

  it('forwards a lookup too large to list, and refuses a team id that is no Linear id', async () => {
    api.stub('GET', '/v1/integrations/linear/teams', { status: 409, code: 'LINEAR_LOOKUP_TOO_LARGE' });
    expect((await send(jar, '/api/integrations/linear/teams')).status).toBe(409);
    api.clearCalls();
    expect((await send(jar, '/api/integrations/linear/teams/not%20an%20id/states')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe("a product's Linear link", () => {
  it('reads, saves and removes the link through the API as the agent', async () => {
    api.stub('GET', `/v1/products/${PRODUCT}/linear`, { status: 200, body: { linked: false, link: null } });
    expect(await (await send(jar, `/api/products/${PRODUCT}/linear`)).json()).toEqual({ linked: false, link: null });

    api.stub('PUT', `/v1/products/${PRODUCT}/linear`, { status: 200, body: { linked: false, link: null } });
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/linear`, link)).status).toBe(200);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/linear`)?.body).toEqual(link);

    api.stub('DELETE', `/v1/products/${PRODUCT}/linear`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `/api/products/${PRODUCT}/linear`)).status).toBe(204);
  });

  it.each([
    ['no team', { ...link, teamId: undefined }],
    ['a comment mode the API does not have', { ...link, commentMode: 'EMAIL' }],
    ['a switch that is not a flag', { ...link, content: { publicMessages: 'yes', internalNotes: false } }],
    ['a status that is no id', { ...link, statusesFromLinear: [{ linearStateId: 'state-done', statusId: 'open' }] }],
    ['a field it does not know', { ...link, workspaceId: 'w1' }],
  ])('refuses a link with %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/linear`, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refused link with its status and code', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/linear`, { status: 422, code: 'LINEAR_PRODUCT_LINK_INVALID' });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/linear`, link);
    expect([response.status, await response.json()]).toMatchObject([422, { data: { code: 'LINEAR_PRODUCT_LINK_INVALID' } }]);
  });
});

const TICKET = '00000000-0000-7000-8000-0000000000c1';

describe("a ticket's Linear issue", () => {
  it('reads the issue and creates it through the API as the agent, answering the state the API answered', async () => {
    const none = { linked: false, issue: null, previous: null, creatable: true };
    api.stub('GET', `/v1/tickets/${TICKET}/linear-issue`, { status: 200, body: none });
    expect(await (await send(jar, `/api/tickets/${TICKET}/linear-issue`)).json()).toEqual(none);
    expect(callTo('GET', `/v1/tickets/${TICKET}/linear-issue`)?.headers.authorization).toMatch(/^Bearer /);

    const created = { linked: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, previous: null, creatable: false };
    api.stub('POST', `/v1/tickets/${TICKET}/linear-issue`, { status: 201, body: created });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/linear-issue`);
    expect(await response.json()).toEqual(created);
    expect(callTo('POST', `/v1/tickets/${TICKET}/linear-issue`)).toBeDefined();
  });

  it.each([
    [409, 'LINEAR_PRODUCT_NOT_LINKED'],
    [403, 'LINEAR_ISSUE_NOT_ALLOWED'],
  ])('forwards a %i %s with its status and code', async (status, code) => {
    api.stub('POST', `/v1/tickets/${TICKET}/linear-issue`, { status, code });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/linear-issue`);
    expect([response.status, await response.json()]).toMatchObject([status, { data: { code } }]);
  });

  it('refuses a ticket id that is no id before it reaches the API', async () => {
    expect((await send(jar, '/api/tickets/not-an-id/linear-issue')).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/tickets/not-an-id/linear-issue')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
