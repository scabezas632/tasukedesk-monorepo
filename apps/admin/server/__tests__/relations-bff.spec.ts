import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { panelTestEnv } from './support/panel-env';

/**
 * The routes of the BFF for related tickets and common replies (ADR-0076) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a
 * request, pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Who may relate tickets or reply to them is the API's to decide
 * (golden rules 1 and 9).
 */
const api = await startFakeApi();
afterAll(() => api.close());

await setup({
  rootDir: fileURLToPath(new URL('../../', import.meta.url)),
  server: true,
  build: true,
  setupTimeout: 240_000,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const OTHER_TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const related = { id: OTHER_TICKET, number: 'IBU-8', subject: 'Caída', statusId: OTHER_TICKET, statusCategory: 'OPEN', assigneeId: null, discard: null, relatedAt: '2026-10-21T10:00:00.000Z' };

describe('the related tickets of a ticket (ADR-0076 §1)', () => {
  it('reads them as the agent and answers them as they are', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/related-tickets`, { status: 200, body: { items: [related] } });
    const response = await send(jar, `/api/tickets/${TICKET}/related-tickets`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [related] });
    expect(callTo('GET', `/v1/tickets/${TICKET}/related-tickets`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('relates a ticket: the API gets the other ticket as the agent, and the answer comes back as it is', async () => {
    const answer = { ticketId: TICKET, relatedTicketId: OTHER_TICKET, related: true };
    api.stub('POST', `/v1/tickets/${TICKET}/related-tickets`, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/related-tickets`, { relatedTicketId: OTHER_TICKET });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('POST', `/v1/tickets/${TICKET}/related-tickets`)?.body).toEqual({ relatedTicketId: OTHER_TICKET });
  });

  it('unrelates a ticket: the API gets both tickets as the agent, and the answer comes back as it is', async () => {
    const answer = { ticketId: TICKET, relatedTicketId: OTHER_TICKET, unrelated: true };
    api.stub('DELETE', `/v1/tickets/${TICKET}/related-tickets/${OTHER_TICKET}`, { status: 200, body: answer });
    const response = await mutate(jar, 'DELETE', `/api/tickets/${TICKET}/related-tickets/${OTHER_TICKET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('DELETE', `/v1/tickets/${TICKET}/related-tickets/${OTHER_TICKET}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a ticket that is not an id, a field it does not know, or a change without the CSRF header, without asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/related-tickets`, { relatedTicketId: 'IBU-8' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/related-tickets`, { relatedTicketId: OTHER_TICKET, extra: true })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/IBU-7/related-tickets`, { relatedTicketId: OTHER_TICKET })).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api/tickets/${TICKET}/related-tickets/IBU-8`)).status).toBe(422);
    expect((await send(jar, `/api/tickets/IBU-7/related-tickets`)).status).toBe(422);
    expect((await send(jar, `/api/tickets/${TICKET}/related-tickets/${OTHER_TICKET}`, { method: 'DELETE' })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'TICKET_NOT_RELATABLE', 'OTHER_PRODUCT'],
    [409, 'TICKET_NOT_RELATABLE', 'CLOSED'],
    [409, 'RELATION_LIMIT_REACHED', undefined],
    [403, 'TICKET_RELATION_NOT_ALLOWED', undefined],
    [404, 'TICKET_NOT_FOUND', undefined],
  ])('forwards %s %s (%s) of a relation with its code and reason', async (status, code, reason) => {
    api.stub('POST', `/v1/tickets/${TICKET}/related-tickets`, { status, code, ...(reason === undefined ? {} : { field: 'relatedTicketId', reason }) });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/related-tickets`, { relatedTicketId: OTHER_TICKET });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, ...(reason === undefined ? {} : { reason }) } });
  });
});
