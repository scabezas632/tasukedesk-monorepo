import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The bell's routes of the BFF (SP-17) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, ask the API
 * through the SDK as the agent, and forward the answer or the Problem Details as they are. Whose notices they are is the API's to decide.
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

const NOTICE = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const notice = { id: NOTICE, kind: 'TICKET_ASSIGNED', ticketId: '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03', ticketNumber: 'IBU-4', productId: '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01', createdAt: '2026-10-13T10:00:00.000Z', readAt: null };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the notices of the agent', () => {
  it.each([
    ['a page of notices', '/api/me/notifications?limit=20&cursor=c1', '/v1/me/notifications?limit=20&cursor=c1', { items: [notice], nextCursor: null, unreadCount: 1 }],
    ['the unread count', '/api/me/notifications/unread-count', '/v1/me/notifications/unread-count', { unreadCount: 4 }],
  ])('reads %s from the API as the agent, and returns it as it is', async (_label, path, apiPath, answer) => {
    api.stub('GET', apiPath, { status: 200, body: answer });
    const response = await send(jar, path);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('GET', apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it.each([
    ['one notice read', `/api/me/notifications/${NOTICE}/read`, `/v1/me/notifications/${NOTICE}/read`],
    ['every notice read', '/api/me/notifications/read-all', '/v1/me/notifications/read-all'],
  ])('marks %s through the API: 204', async (_label, path, apiPath) => {
    api.stub('POST', apiPath, { status: 204 });
    const response = await mutate(jar, 'POST', path, {});
    expect(response.status).toBe(204);
    expect(callTo('POST', apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a query the list does not have and an id that is not one, without asking the API', async () => {
    expect((await send(jar, '/api/me/notifications?unread=true')).status).toBe(422);
    expect((await send(jar, '/api/me/notifications?limit=500')).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/me/notifications/IBU-4/read', {})).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refusal of the API with its code', async () => {
    api.stub('POST', `/v1/me/notifications/${NOTICE}/read`, { status: 404, code: 'NOTIFICATION_NOT_FOUND' });
    const response = await mutate(jar, 'POST', `/api/me/notifications/${NOTICE}/read`, {});
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'NOTIFICATION_NOT_FOUND' } });
  });
});
