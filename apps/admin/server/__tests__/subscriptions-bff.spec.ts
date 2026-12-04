import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the BFF for what an agent follows (ADR-0140 §1, §6) and for whether Slack direct messages are on (ADR-0140 §3, §5), as a browser meets them: the built Nuxt server
 * against a stand-in for the API. They check the SHAPE of a request, ask the API through the SDK as the agent and forward the answer or the Problem Details as they are; who may follow
 * what, and the cap of 200, are the API's to decide (golden rule 9).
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

const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const CONTACT = '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the subscriptions of the agent', () => {
  it('reads the own list as the agent and forwards it as it is', async () => {
    const list = { items: [{ target: 'COMPANY', targetId: COMPANY, name: 'Acme', companyName: null, createdAt: '2026-12-03T10:00:00.000Z' }] };
    api.stub('GET', '/v1/me/subscriptions', { status: 200, body: list });
    const response = await send(jar, '/api/me/subscriptions');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    expect(callTo('GET', '/v1/me/subscriptions')?.headers.authorization).toMatch(/^Bearer /);
  });

  it.each([
    ['companies', COMPANY],
    ['contacts', CONTACT],
  ])('follows and unfollows one of the %s, with no body', async (target, id) => {
    api.stub('PUT', `/v1/me/subscriptions/${target}/${id}`, { status: 204 });
    api.stub('DELETE', `/v1/me/subscriptions/${target}/${id}`, { status: 204 });
    const followed = await mutate(jar, 'PUT', `/api/me/subscriptions/${target}/${id}`);
    expect(followed.status).toBe(204);
    expect(callTo('PUT', `/v1/me/subscriptions/${target}/${id}`)?.headers.authorization).toMatch(/^Bearer /);
    const unfollowed = await mutate(jar, 'DELETE', `/api/me/subscriptions/${target}/${id}`);
    expect(unfollowed.status).toBe(204);
    expect(callTo('DELETE', `/v1/me/subscriptions/${target}/${id}`)).toBeDefined();
  });

  it.each([
    ['not readable', 404, 'COMPANY_NOT_FOUND'],
    ['past the cap', 422, 'SUBSCRIPTION_LIMIT_REACHED'],
  ])('forwards the refusal of a follow that is %s', async (_label, status, code) => {
    api.stub('PUT', `/v1/me/subscriptions/companies/${COMPANY}`, { status, code });
    const response = await mutate(jar, 'PUT', `/api/me/subscriptions/companies/${COMPANY}`);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it.each([
    ['a target that is not offered', `/api/me/subscriptions/tickets/${COMPANY}`],
    ['an id that is not an id', '/api/me/subscriptions/companies/not-an-id'],
  ])('refuses %s without asking the API', async (_label, path) => {
    const response = await mutate(jar, 'PUT', path);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('Slack direct messages', () => {
  it.each(['AVAILABLE', 'ORGANIZATION_OFF', 'NO_SLACK_USER'])('tells the agent %s as it is', async (status) => {
    api.stub('GET', '/v1/me/slack-direct-messages', { status: 200, body: { status } });
    const response = await send(jar, '/api/me/slack-direct-messages');
    expect(await response.json()).toEqual({ status });
    expect(callTo('GET', '/v1/me/slack-direct-messages')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards the refusal when Slack cannot be reached', async () => {
    api.stub('GET', '/v1/me/slack-direct-messages', { status: 503, code: 'SLACK_UNAVAILABLE' });
    const response = await send(jar, '/api/me/slack-direct-messages');
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ data: { code: 'SLACK_UNAVAILABLE' } });
  });

  it('reads and changes the switch of the organization', async () => {
    api.stub('GET', '/v1/installation/slack-direct-messages', { status: 200, body: { enabled: false, updatedAt: null } });
    api.stub('PUT', '/v1/installation/slack-direct-messages', { status: 200, body: { enabled: true, updatedAt: '2026-12-03T10:00:00.000Z' } });
    expect(await (await send(jar, '/api/installation/slack/direct-messages')).json()).toEqual({ enabled: false, updatedAt: null });
    const changed = await mutate(jar, 'PUT', '/api/installation/slack/direct-messages', { enabled: true });
    expect(changed.status).toBe(200);
    expect(callTo('PUT', '/v1/installation/slack-direct-messages')?.body).toEqual({ enabled: true });
  });

  it.each([{ enabled: 'yes' }, { enabled: true, productId: COMPANY }])('refuses a change that is not a flag and nothing else (%j) without asking the API', async (body) => {
    const response = await mutate(jar, 'PUT', '/api/installation/slack/direct-messages', body);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal to who is not the organization administrator', async () => {
    api.stub('PUT', '/v1/installation/slack-direct-messages', { status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await mutate(jar, 'PUT', '/api/installation/slack/direct-messages', { enabled: true });
    expect(response.status).toBe(403);
  });
});
