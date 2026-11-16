import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the BFF for related tickets and common replies (ADR-0076), and for bulk actions (ADR-0084, which relate tickets too), as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a
 * request, pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Who may relate tickets or reply to them is the API's to decide
 * (golden rules 1 and 9).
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
const OTHER_TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const related = { id: OTHER_TICKET, number: 'IBU-8', subject: 'Caída', statusId: OTHER_TICKET, statusCategory: 'OPEN', assigneeId: null, discard: null, relatedAt: '2026-10-21T10:00:00.000Z' };

describe('the time in each status of a ticket (ADR-0114)', () => {
  it('reads it as the agent and answers it as it is, the origin included', async () => {
    const body = { ticketId: TICKET, measurement: 'MEASURED', intervals: [], totals: [], origin: { kind: 'MOVE', ticketId: OTHER_TICKET, number: 'TEC-7', productId: OTHER_TICKET, productName: 'Tecnología', intervals: [] } };
    api.stub('GET', `/v1/tickets/${TICKET}/time-in-status`, { status: 200, body });
    const response = await send(jar, `/api/tickets/${TICKET}/time-in-status`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(body);
    expect(callTo('GET', `/v1/tickets/${TICKET}/time-in-status`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards the refusal of the API and refuses a ticket that is not an id without asking it', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/time-in-status`, { status: 404, code: 'TICKET_NOT_FOUND' });
    expect((await send(jar, `/api/tickets/${TICKET}/time-in-status`)).status).toBe(404);
    api.clearCalls();
    expect((await send(jar, `/api/tickets/IBU-7/time-in-status`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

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

const COMMON_REPLY = '4e1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const record = { id: COMMON_REPLY, status: 'PREPARING', group: { kind: 'RELATED', ticketId: TICKET }, authorId: TICKET, body: 'Ya está resuelto', attachmentIds: [], requestedAt: '2026-10-21T12:00:00.000Z', sendAt: null, tickets: [] };

describe('the common reply (ADR-0076 §3-7)', () => {
  it('sends it: the API gets the group, the tickets chosen, the text and the files as the agent, and the id comes back', async () => {
    const body = { group: { kind: 'RELATED', ticketId: TICKET }, ticketIds: [TICKET, OTHER_TICKET], body: 'Ya está resuelto', attachmentIds: [COMMON_REPLY] };
    api.stub('POST', '/v1/common-replies', { status: 201, body: { id: COMMON_REPLY } });
    const response = await mutate(jar, 'POST', '/api/common-replies', body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: COMMON_REPLY });
    const call = callTo('POST', '/v1/common-replies');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it('reads its progress and undoes it as the agent, and answers as the API does', async () => {
    api.stub('GET', `/v1/common-replies/${COMMON_REPLY}`, { status: 200, body: record });
    api.stub('POST', `/v1/common-replies/${COMMON_REPLY}/cancel`, { status: 200, body: { ...record, status: 'CANCELLED' } });
    const read = await send(jar, `/api/common-replies/${COMMON_REPLY}`);
    expect(await read.json()).toEqual(record);
    const undone = await mutate(jar, 'POST', `/api/common-replies/${COMMON_REPLY}/cancel`);
    expect(undone.status).toBe(200);
    expect(await undone.json()).toEqual({ ...record, status: 'CANCELLED' });
    expect(callTo('POST', `/v1/common-replies/${COMMON_REPLY}/cancel`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a group it does not know, no ticket, more than 200, a blank text without files, a field it does not know or a change without the CSRF header, without asking the API', async () => {
    const valid = { group: { kind: 'RELATED', ticketId: TICKET }, ticketIds: [TICKET], body: 'Hola' };
    expect((await mutate(jar, 'POST', '/api/common-replies', { ...valid, group: { kind: 'CC', ticketId: TICKET } })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/common-replies', { ...valid, ticketIds: [] })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/common-replies', { ...valid, ticketIds: Array.from({ length: 201 }, () => TICKET) })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/common-replies', { ...valid, body: '   ' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/common-replies', { ...valid, visibility: 'INTERNAL' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/common-replies/not-an-id/cancel')).status).toBe(422);
    expect((await send(jar, `/api/common-replies/${COMMON_REPLY}/cancel`, { method: 'POST' })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'COMMON_REPLY_TICKETS_REFUSED', 'CLOSED'],
    [403, 'COMMON_REPLY_NOT_ALLOWED', undefined],
    [404, 'COMMON_REPLY_GROUP_NOT_FOUND', undefined],
  ])('forwards %s %s (%s) of a send with its code and reason', async (status, code, reason) => {
    api.stub('POST', '/v1/common-replies', { status, code, ...(reason === undefined ? {} : { field: 'ticketIds', reason }) });
    const response = await mutate(jar, 'POST', '/api/common-replies', { group: { kind: 'RELATED', ticketId: TICKET }, ticketIds: [TICKET], body: 'Hola' });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, ...(reason === undefined ? {} : { reason }) } });
  });

  it('forwards COMMON_REPLY_CANCEL_NOT_ALLOWED of an undo by someone who is not the author', async () => {
    api.stub('POST', `/v1/common-replies/${COMMON_REPLY}/cancel`, { status: 403, code: 'COMMON_REPLY_CANCEL_NOT_ALLOWED' });
    const response = await mutate(jar, 'POST', `/api/common-replies/${COMMON_REPLY}/cancel`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'COMMON_REPLY_CANCEL_NOT_ALLOWED' } });
  });
});

// ADR-0084 §8: a bulk action as the panel sends it; the BFF checks its shape and the API answers each ticket (the single routes' rules, ticket by ticket).
describe('a bulk action on the selected tickets (ADR-0084)', () => {
  const results = { results: [{ ticketId: TICKET, outcome: 'CHANGED' }, { ticketId: OTHER_TICKET, outcome: 'REFUSED', code: 'TICKET_NOT_MODIFIABLE' }] };

  it.each([
    { type: 'ASSIGN', agentId: null },
    { type: 'ASSIGN', agentId: OTHER_TICKET },
    { type: 'SET_PRIORITY', priority: 'HIGH' },
    { type: 'SET_TOPIC', topicId: OTHER_TICKET },
    { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' },
    { type: 'RELATE', mainTicketId: TICKET },
    { type: 'DISCARD', reason: 'SPAM' },
    { type: 'RESTORE' },
  ])('sends %o for the tickets as the agent, and answers each ticket as the API does', async (action) => {
    api.stub('POST', '/v1/ticket-bulk-actions', { status: 200, body: results });
    const body = { ticketIds: [TICKET, OTHER_TICKET], action };
    const response = await mutate(jar, 'POST', '/api/ticket-bulk-actions', body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(results);
    const call = callTo('POST', '/v1/ticket-bulk-actions');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it('refuses no ticket, more than 100, a ticket that is not an id, an action it does not know, a field it does not know or a change without the CSRF header, without asking the API', async () => {
    const valid = { ticketIds: [TICKET], action: { type: 'RESTORE' } };
    const many = Array.from({ length: 101 }, (_, index) => `2c1f6c1e-6a1b-4a3c-9f0e-${String(index).padStart(12, '0')}`);
    for (const body of [
      { ...valid, ticketIds: [] },
      { ...valid, ticketIds: many },
      { ...valid, ticketIds: ['IBU-7'] },
      { ...valid, action: { type: 'REPLY' } },
      { ...valid, action: { type: 'SET_PRIORITY', priority: 'SOON' } },
      { ...valid, action: { type: 'RESTORE', extra: true } },
      { ...valid, extra: true },
    ]) {
      expect((await mutate(jar, 'POST', '/api/ticket-bulk-actions', body)).status, JSON.stringify(body).slice(0, 80)).toBe(422);
    }
    expect((await send(jar, '/api/ticket-bulk-actions', { method: 'POST', body: JSON.stringify(valid), headers: { 'content-type': 'application/json' } })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refusal of the whole action with its code', async () => {
    api.stub('POST', '/v1/ticket-bulk-actions', { status: 422, code: 'TICKETS_OF_SEVERAL_PRODUCTS' });
    const response = await mutate(jar, 'POST', '/api/ticket-bulk-actions', { ticketIds: [TICKET, OTHER_TICKET], action: { type: 'RESTORE' } });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKETS_OF_SEVERAL_PRODUCTS' } });
  });
});
