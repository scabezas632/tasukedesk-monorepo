import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { SLA_VALIDATION_PROBLEM_BODY } from './support/sla-validation-problem';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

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
  setupTimeout: PANEL_SETUP_TIMEOUT_MS,
  env: panelTestEnv({
    NUXT_TASUKE_API_URL: api.url,
    NUXT_AGENT_PROVIDERS: JSON.stringify([{ name: 'dev-idp', label: 'Development', ssoUrl: 'http://127.0.0.1:4010/tasuke/sso' }]),
  }),
});

const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const OTHER_PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const MESSAGE = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const AGENT = '4e3f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const STATUS = '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';
const TEAM = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const TOPIC = '7b6f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a08';
const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const KEY = 'ae9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a11';
const CONTACT = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const PROVIDER = 'bf0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a12';
const KID = 'q3V0aGVudGljYXRlZC1rZXk';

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

  it('passes the history filters of a company and of a customer to the API, and refuses an id that is not one', async () => {
    api.stub('GET', `/v1/tickets?companyId=${COMPANY}&contactId=${CONTACT}&limit=30`, { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/tickets?companyId=${COMPANY}&contactId=${CONTACT}&limit=30`);
    expect(response.status).toBe(200);
    expect(callTo('GET', `/v1/tickets?companyId=${COMPANY}&contactId=${CONTACT}&limit=30`)?.headers.authorization).toMatch(/^Bearer /);
    api.clearCalls();
    expect((await send(jar, '/api/tickets?contactId=jane@acme.test')).status).toBe(422);
    expect((await send(jar, '/api/tickets?companyId=acme')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  // ADR-0118 §10: the clauses by custom field value and the columns reach the API as they are; which operator a field takes is the API's to say.
  it('passes the custom field clauses and columns to the API, and refuses a malformed clause', async () => {
    const clauses = `customField=${TICKET}%3Ais%3Aweb&customField=${TICKET}%3Agte%3A10&customFieldColumn=${CONTACT}`;
    api.stub('GET', `/v1/tickets?productId=${PRODUCT}&${clauses}&limit=30`, { status: 200, body: { items: [], nextCursor: null } });
    expect((await send(jar, `/api/tickets?productId=${PRODUCT}&${clauses}&limit=30`)).status).toBe(200);
    expect(callTo('GET', `/v1/tickets?productId=${PRODUCT}&${clauses}&limit=30`)).toBeDefined();
    api.clearCalls();
    expect((await send(jar, `/api/tickets?productId=${PRODUCT}&customField=platform%3Ais%3Aweb`)).status).toBe(422);
    expect((await send(jar, `/api/tickets?productId=${PRODUCT}&customField=${TICKET}%3Acontains%3Aweb`)).status).toBe(422);
    expect((await send(jar, `/api/tickets/status-counts?productId=${PRODUCT}&customFieldColumn=${CONTACT}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  // ADR-0058 §4: «Vencidos» reaches the API as it is; the order of the page stays the API's (triage: priority, then the SLA due first).
  it('passes the breached filter to the API, and refuses any other value of it', async () => {
    api.stub('GET', `/v1/tickets?productId=${PRODUCT}&sort=triage&breached=true&limit=30`, { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/tickets?productId=${PRODUCT}&sort=triage&breached=true&limit=30`);
    expect(response.status).toBe(200);
    expect(callTo('GET', `/v1/tickets?productId=${PRODUCT}&sort=triage&breached=true&limit=30`)).toBeDefined();
    api.clearCalls();
    expect((await send(jar, '/api/tickets?breached=yes')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('passes several values of a filter on to the API as the parameter repeated', async () => {
    api.stub('GET', `/v1/tickets?productId=${PRODUCT}&assignee=me&assignee=unassigned&priority=HIGH&priority=URGENT&limit=30`, { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/tickets?productId=${PRODUCT}&assignee=me&assignee=unassigned&priority=HIGH&priority=URGENT&limit=30`);
    expect(response.status).toBe(200);
    expect(callTo('GET', `/v1/tickets?productId=${PRODUCT}&assignee=me&assignee=unassigned&priority=HIGH&priority=URGENT&limit=30`)).toBeDefined();
  });

  it('refuses a malformed query with VALIDATION_FAILED before it reaches the API', async () => {
    const response = await send(jar, '/api/tickets?priority=URGENTE&surprise=1');
    expect(response.status).toBe(422);
    const body = (await response.json()) as { data: { code: string; errors: { pointer: string }[] } };
    expect(body.data.code).toBe('VALIDATION_FAILED');
    expect(body.data.errors.map((e) => e.pointer).sort()).toEqual(['/priority/0', '/surprise']);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the problem of the API, so the panel can pick the words by its code', async () => {
    api.stub('GET', '/v1/tickets', { status: 403, code: 'TICKET_LIST_NOT_ALLOWED' });
    const response = await send(jar, '/api/tickets');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_LIST_NOT_ALLOWED' } });
  });
});

// ADR-0064 §5: the counts of the board's columns, with the filters of the list and no paging.
describe('the counts of the columns of the board', () => {
  const OTHER_STATUS = '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a13';

  it('passes the filters and the statuses to GET /v1/tickets/status-counts as the agent, and returns the counts as they are', async () => {
    const counts = { counts: [{ statusId: STATUS, count: 1000, capped: true }, { statusId: OTHER_STATUS, count: 0, capped: false }] };
    const query = `productId=${PRODUCT}&assignee=me&priority=URGENT&statusIds=${STATUS}%2C${OTHER_STATUS}`;
    api.stub('GET', `/v1/tickets/status-counts?${query}`, { status: 200, body: counts });
    const response = await send(jar, `/api/tickets/status-counts?${query}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(counts);
    expect(callTo('GET', `/v1/tickets/status-counts?${query}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a query without a product, with paging, or with statuses that are not ids, before it reaches the API', async () => {
    for (const query of [`statusIds=${STATUS}`, `productId=${PRODUCT}&sort=newest`, `productId=${PRODUCT}&cursor=c2`, `productId=${PRODUCT}&statusIds=open,closed`]) {
      const response = await send(jar, `/api/tickets/status-counts?${query}`);
      expect(response.status, query).toBe(422);
      expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    }
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the problem of the API, so the panel can pick the words by its code', async () => {
    api.stub('GET', `/v1/tickets/status-counts?productId=${PRODUCT}`, { status: 422, code: 'STATUS_CATEGORY_MISMATCH' });
    const response = await send(jar, `/api/tickets/status-counts?productId=${PRODUCT}`);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'STATUS_CATEGORY_MISMATCH' } });
  });
});

// ADR-0058 §3: a reply may carry «Esperar respuesta del cliente»; the API decides whether it applies (409 REPLY_MARK_NOT_APPLICABLE without an open escalation).
describe('a reply to the customer', () => {
  const replies = `/api/tickets/${TICKET}/replies`;
  const apiReplies = `/v1/tickets/${TICKET}/replies`;
  const scheduled = { id: MESSAGE, deliverAt: '2026-10-15T12:00:30.000Z' };

  it('sends the text to the API as it is, without a mark it was not given', async () => {
    api.stub('POST', apiReplies, { status: 201, body: scheduled });
    const response = await mutate(jar, 'POST', replies, { body: 'Hola' });
    expect(response.ok).toBe(true);
    expect(callTo('POST', apiReplies)?.body).toEqual({ body: 'Hola' });
  });

  it('passes the mark that waits for the customer, and forwards the API refusal when it does not apply', async () => {
    api.stub('POST', apiReplies, { status: 201, body: scheduled });
    await mutate(jar, 'POST', replies, { body: 'Hola', awaitCustomerReply: true });
    expect(callTo('POST', apiReplies)?.body).toEqual({ body: 'Hola', awaitCustomerReply: true });
    api.stub('POST', apiReplies, { status: 409, code: 'REPLY_MARK_NOT_APPLICABLE' });
    const refused = await mutate(jar, 'POST', replies, { body: 'Hola', awaitCustomerReply: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'REPLY_MARK_NOT_APPLICABLE' } });
  });

  // ADR-0087 §1, §4: the markdown of a reply up to 25,000 characters reaches the API; an undone reply comes back with the format it was written in.
  it('passes a reply up to the 25,000 characters of its markdown, and refuses one longer before it reaches the API', async () => {
    api.stub('POST', apiReplies, { status: 201, body: scheduled });
    expect((await mutate(jar, 'POST', replies, { body: 'x'.repeat(25_000) })).ok).toBe(true);
    const longer = await mutate(jar, 'POST', replies, { body: 'x'.repeat(25_001) });
    expect(longer.status).toBe(422);
    expect(api.count(apiReplies)).toBe(1);
  });

  it('answers the undo with the text of the reply and its format', async () => {
    api.stub('POST', `${apiReplies}/${MESSAGE}/cancel`, { status: 200, body: { id: MESSAGE, body: 'Hola **Jane**', bodyFormat: 'MARKDOWN' } });
    const response = await mutate(jar, 'POST', `${replies}/${MESSAGE}/cancel`);
    expect(await response.json()).toEqual({ id: MESSAGE, body: 'Hola **Jane**', bodyFormat: 'MARKDOWN' });
  });

  // ADR-0141 §3, §5, §8: the copy changes and the conversation travel with the reply; the API decides (409 TICKET_HAS_NO_EMAIL_CONVERSATION, 422 PARTICIPANT_*).
  it('passes the copy changes and «Incluir la conversación» to the API, and forwards its refusal with the code', async () => {
    api.stub('POST', apiReplies, { status: 201, body: scheduled });
    await mutate(jar, 'POST', replies, { body: 'Hola', cc: { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, includeConversation: true });
    expect(callTo('POST', apiReplies)?.body).toEqual({ body: 'Hola', cc: { add: ['ana@acme.example.com'], remove: ['bob@acme.example.com'] }, includeConversation: true });
    api.stub('POST', apiReplies, { status: 422, code: 'PARTICIPANT_IS_CONTACT' });
    const refused = await mutate(jar, 'POST', replies, { body: 'Hola', cc: { add: ['jane@acme.example.com'] } });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'PARTICIPANT_IS_CONTACT' } });
  });

  // ADR-0145 §8: so does the link to complete the missing fields; the API decides (409 FIELD_REQUEST_LINK_UNAVAILABLE).
  it('passes the link to complete the missing fields to the API, and forwards its refusal with the code', async () => {
    api.stub('POST', apiReplies, { status: 201, body: scheduled });
    await mutate(jar, 'POST', replies, { body: 'Hola', requestMissingFields: true });
    expect(callTo('POST', apiReplies)?.body).toEqual({ body: 'Hola', requestMissingFields: true });
    api.stub('POST', apiReplies, { status: 409, code: 'FIELD_REQUEST_LINK_UNAVAILABLE' });
    const refused = await mutate(jar, 'POST', replies, { body: 'Hola', requestMissingFields: true });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'FIELD_REQUEST_LINK_UNAVAILABLE' } });
    expect((await mutate(jar, 'POST', replies, { body: 'Hola', requestMissingFields: 'yes' })).status).toBe(422);
  });

  it('refuses a copy that is not lists of text, or a conversation mark that is not a boolean, before it reaches the API', async () => {
    expect((await mutate(jar, 'POST', replies, { body: 'Hola', cc: { add: 'ana@acme.example.com' } })).status).toBe(422);
    expect((await mutate(jar, 'POST', replies, { body: 'Hola', cc: { other: [] } })).status).toBe(422);
    expect((await mutate(jar, 'POST', replies, { body: 'Hola', includeConversation: 'yes' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a mark that is not a boolean before it reaches the API', async () => {
    const response = await mutate(jar, 'POST', replies, { body: 'Hola', awaitCustomerReply: 'yes' });
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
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
    ['changes the topic', 'PUT', `/api/tickets/${TICKET}/topic`, { topicId: TOPIC }, `/v1/tickets/${TICKET}/topic`, 204, undefined],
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
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/topic`, { topicId: 'Facturación' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/topic`, {})).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/topic`, { topicId: null })).status).toBe(422); // a change never takes the topic out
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

// ADR-0095 section 9: moving a ticket to another product. The BFF checks the shape; who may move it and to where is the API's.
describe('moving a ticket to another product', () => {
  const moved = { fromTicketId: TICKET, toTicketId: MESSAGE, number: 'ABC-12' };
  const full = { productId: OTHER_PRODUCT, reason: 'Es de otro producto', topicId: TOPIC, noteIds: [MESSAGE], expectedVersion: 4 };

  it.each([
    ['with every field', full],
    ['with the product and the reason only', { productId: OTHER_PRODUCT, reason: 'Es de otro producto' }],
  ])('moves it %s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, body) => {
    api.stub('POST', `/v1/tickets/${TICKET}/product-move`, { status: 200, body: moved });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/product-move`, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(moved);
    const call = callTo('POST', `/v1/tickets/${TICKET}/product-move`);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it('refuses a malformed move without asking the API', async () => {
    for (const body of [
      { ...full, extra: true },
      { ...full, productId: 'ABC' },
      { reason: 'Es de otro producto' },
      { ...full, reason: '   ' },
      { ...full, reason: 'x'.repeat(2001) },
      { ...full, topicId: 'Facturación' },
      { ...full, noteIds: ['IBU-7'] },
      { ...full, noteIds: Array.from({ length: 51 }, () => MESSAGE) },
      { ...full, expectedVersion: -1 },
    ]) {
      expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/product-move`, body)).status, JSON.stringify(body).slice(0, 80)).toBe(422);
    }
    expect((await mutate(jar, 'POST', '/api/tickets/IBU-7/product-move', full)).status).toBe(422);
    expect((await send(jar, `/api/tickets/${TICKET}/product-move`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(full) })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'TICKET_NOT_MOVABLE', 'OPEN_ESCALATIONS'],
    [409, 'TICKET_NOT_MOVABLE', 'DESTINATION_HAS_NO_MAILBOX'],
    [409, 'PRODUCT_NOT_ACCEPTING_TICKETS', undefined],
    [409, 'CONCURRENT_MODIFICATION', undefined],
    [403, 'TICKET_MOVE_NOT_ALLOWED', undefined],
    [404, 'TICKET_NOT_FOUND', undefined],
  ])('forwards %s %s (%s) with its code and reason', async (status, code, reason) => {
    api.stub('POST', `/v1/tickets/${TICKET}/product-move`, { status, code, ...(reason === undefined ? {} : { reason }) });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/product-move`, full);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, ...(reason === undefined ? {} : { reason }) } });
  });
});

// ADR-0095 section 10: splitting a message into a ticket of another product. Without a product it is the split of always, with no body; who may split and to where is the API's.
describe('splitting a message into another product', () => {
  const path = `/api/tickets/${TICKET}/messages/${MESSAGE}/split`;
  const apiPath = `/v1/tickets/${TICKET}/messages/${MESSAGE}/split`;
  const opened = { id: MESSAGE, number: 'ABC-12' };
  const full = { productId: OTHER_PRODUCT, topicId: TOPIC, reason: 'Es de otro producto' };

  it.each([
    ['with the product, the topic and the reason', full],
    ['with the product and the reason only', { productId: OTHER_PRODUCT, reason: 'Es de otro producto' }],
  ])('splits it %s: the API gets the same request as the agent', async (_label, body) => {
    api.stub('POST', apiPath, { status: 201, body: opened });
    const response = await mutate(jar, 'POST', path, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(opened);
    expect(callTo('POST', apiPath)?.body).toEqual(body);
  });

  it('trims the reason before the API reads it', async () => {
    api.stub('POST', apiPath, { status: 201, body: opened });
    await mutate(jar, 'POST', path, { productId: OTHER_PRODUCT, reason: '  Es de otro producto  ' });
    expect(callTo('POST', apiPath)?.body).toEqual({ productId: OTHER_PRODUCT, reason: 'Es de otro producto' });
  });

  it('sends no body for an empty one: the split of always', async () => {
    api.stub('POST', apiPath, { status: 201, body: opened });
    expect((await mutate(jar, 'POST', path, {})).status).toBe(200);
    expect(callTo('POST', apiPath)?.body).toBeUndefined();
  });

  it('refuses a malformed split without asking the API', async () => {
    for (const body of [
      { ...full, extra: true },
      { ...full, productId: 'ABC' },
      { productId: OTHER_PRODUCT },
      { ...full, reason: '   ' },
      { ...full, reason: 'x'.repeat(2001) },
      { ...full, topicId: 'Facturación' },
      { topicId: TOPIC, reason: 'Sin producto' },
    ]) {
      expect((await mutate(jar, 'POST', path, body)).status, JSON.stringify(body).slice(0, 80)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'TICKET_NOT_MOVABLE', 'DESTINATION_HAS_NO_MAILBOX'],
    [409, 'TICKET_NOT_MODIFIABLE', undefined],
    [409, 'PRODUCT_NOT_ACCEPTING_TICKETS', undefined],
    [403, 'SPLIT_NOT_ALLOWED', undefined],
    [404, 'PRODUCT_NOT_FOUND', undefined],
  ])('forwards %s %s (%s) with its code and reason', async (status, code, reason) => {
    api.stub('POST', apiPath, { status, code, ...(reason === undefined ? {} : { reason }) });
    const response = await mutate(jar, 'POST', path, full);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, ...(reason === undefined ? {} : { reason }) } });
  });
});

// ADR-0095 section 2: the products a ticket may be moved to, which any agent of the organization reads (the API decides).
describe('the destinations of a move', () => {
  it('lists them with their active topics as the API answers them, read as the agent', async () => {
    const targets = { items: [{ id: OTHER_PRODUCT, name: 'Obras', topics: [{ id: TOPIC, name: 'Accesos', parentTopicId: null, depth: 1 }] }] };
    api.stub('GET', '/v1/ticket-move-targets', { status: 200, body: targets });
    const response = await send(jar, '/api/ticket-move-targets');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(targets);
    expect(callTo('GET', '/v1/ticket-move-targets')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards the group of a ticket that entered through one, so only its products come back (ADR-0116 §13), and refuses a group that is not an id', async () => {
    const GROUP = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
    const targets = { items: [{ id: OTHER_PRODUCT, name: 'Obras', topics: [] }] };
    api.stub('GET', `/v1/ticket-move-targets?groupId=${GROUP}`, { status: 200, body: targets });
    const response = await send(jar, `/api/ticket-move-targets?groupId=${GROUP}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(targets);
    expect(callTo('GET', `/v1/ticket-move-targets?groupId=${GROUP}`)?.headers.authorization).toMatch(/^Bearer /);
    api.clearCalls();
    expect((await send(jar, '/api/ticket-move-targets?groupId=portal')).status).toBe(422);
    expect((await send(jar, `/api/ticket-move-targets?productId=${OTHER_PRODUCT}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refusal of the API with its code', async () => {
    api.stub('GET', '/v1/ticket-move-targets', { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const response = await send(jar, '/api/ticket-move-targets');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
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

  // ADR-0170 §8: the menu of Dojo offers the pages of Desk's product in use, and both applications name the same one because this list goes by the roles for the administrator too.
  it.each([false, true])('lists nothing for an agent with no role in any product (administrator of the organization: %s)', async (platformAdmin) => {
    api.setMe({ platformAdmin });
    expect((await (await send(jar, '/api/products')).json()) as unknown).toEqual({ items: [] });
  });
});

describe('the directory of a product', () => {
  const dir = `/v1/products/${PRODUCT}`;

  it('gathers statuses, topics, teams, agents, companies and the tag catalog (ADR-0091), following every cursor', async () => {
    const catalog = { productId: PRODUCT, defaultNewStatusId: STATUS, statuses: [{ id: STATUS, name: 'Nuevo', category: 'NEW', archived: false, syncRole: null }] };
    api.stub('GET', `${dir}/statuses`, { status: 200, body: catalog });
    api.stub('GET', `${dir}/topics?limit=100`, { status: 200, body: { items: [{ id: 't1', name: 'Acceso', archived: false }], nextCursor: 'p2' } });
    api.stub('GET', `${dir}/topics?limit=100&cursor=p2`, { status: 200, body: { items: [{ id: 't2', name: 'Facturación', archived: true }], nextCursor: null } });
    api.stub('GET', `${dir}/teams?limit=100`, { status: 200, body: { items: [{ id: 'team1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: [AGENT] }], nextCursor: null } });
    api.stub('GET', `${dir}/agents?limit=100`, { status: 200, body: { items: [{ id: AGENT, displayName: 'Ada Agent', active: true }], nextCursor: null } });
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [{ id: 'c1', name: 'Acme', domains: ['acme.test'] }], nextCursor: null } });
    const tags = [{ id: 'tg1', productId: PRODUCT, name: 'Riesgo de churn', color: 'red', archived: false }, { id: 'tg2', productId: PRODUCT, name: 'Migración', color: null, archived: true }];
    api.stub('GET', `${dir}/tags`, { status: 200, body: { items: tags } });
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
      tags,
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
    api.stub('GET', `${dir}/tags`, { status: 200, body: { items: [] } });
    const response = await send(jar, `/api/products/${PRODUCT}/directory`);
    expect(response.status).toBe(500);
  });

  it('fails as a whole when one read fails, so no name is ever taken for another', async () => {
    api.stub('GET', `${dir}/statuses`, { status: 200, body: { productId: PRODUCT, defaultNewStatusId: STATUS, statuses: [] } });
    api.stub('GET', `${dir}/topics?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/teams?limit=100`, { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/agents?limit=100`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [], nextCursor: null } });
    api.stub('GET', `${dir}/tags`, { status: 200, body: { items: [] } });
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

describe('the versions of the workflow and publishing the next one', () => {
  const versions = `/v1/products/${PRODUCT}/workflow-versions`;
  const edge = (from: string, to: string, extra: Record<string, unknown> = {}) => ({ fromStatusId: from, toStatusId: to, conditions: { minimumRole: null, assigneeOnly: false, teamIds: [TEAM] }, validators: [], ...extra });
  const graph = { basedOnVersion: 2, transitions: [edge(STATUS, AGENT), edge(AGENT, STATUS, { validators: ['NO_OPEN_ESCALATIONS'] })] };

  it('lists them newest first, a page at a time, as the API does', async () => {
    const page = { items: [{ id: 'w2', productId: PRODUCT, number: 2, publishedAt: '2026-10-02T00:00:00Z', transitionCount: 11 }], nextCursor: '1' };
    api.stub('GET', `${versions}?limit=50&cursor=2`, { status: 200, body: page });
    const response = await send(jar, `/api/products/${PRODUCT}/workflow-versions?limit=50&cursor=2`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    expect(callTo('GET', `${versions}?limit=50&cursor=2`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a list query with a parameter it does not know, and a product that is not an id', async () => {
    expect((await send(jar, `/api/products/${PRODUCT}/workflow-versions?sort=asc`)).status).toBe(422);
    expect((await send(jar, '/api/products/not-an-id/workflow-versions')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('publishes the complete graph and the version it was based on, exactly as the agent sent them', async () => {
    api.stub('POST', versions, { status: 201, body: { number: 3 } });
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions`, graph);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ number: 3 });
    const call = callTo('POST', versions);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(graph);
  });

  it('asks which automation rules a draft would stop, forwarding the complete graph and the answer (ADR-0144 §5)', async () => {
    const answer = { items: [{ id: AGENT, name: 'Regla', statusIds: [STATUS] }] };
    api.stub('POST', `${versions}/automation-check`, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions/automation-check`, { transitions: graph.transitions });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('POST', `${versions}/automation-check`)?.body).toEqual({ transitions: graph.transitions });
    expect(callTo('POST', versions)).toBeUndefined();
  });

  it.each([
    ['the version of a publication', graph],
    ['no edges', { transitions: [] }],
    ['more than 1000 edges', { transitions: Array.from({ length: 1001 }, () => edge(STATUS, AGENT)) }],
  ] as const)('refuses to check a draft with %s before it reaches the API', async (_label, body) => {
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions/automation-check`, body)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('accepts an edge with no conditions and no validators, which the API reads as no restriction', async () => {
    api.stub('POST', versions, { status: 201, body: { number: 3 } });
    const body = { basedOnVersion: 1, transitions: [{ fromStatusId: STATUS, toStatusId: AGENT }] };
    expect((await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions`, body)).status).toBe(200);
    expect(callTo('POST', versions)?.body).toEqual(body);
  });

  it.each([
    ['a field the API does not know', { ...graph, number: 3 }],
    ['an edge with a field the API does not know', { ...graph, transitions: [{ ...edge(STATUS, AGENT), label: 'x' }] }],
    ['conditions with a field the API does not know', { ...graph, transitions: [edge(STATUS, AGENT, { conditions: { teamIds: [], channel: 'SLACK' } })] }],
    ['no version to base it on', { transitions: graph.transitions }],
    ['version zero', { ...graph, basedOnVersion: 0 }],
    ['a version that is not whole', { ...graph, basedOnVersion: 1.5 }],
    ['no edges', { ...graph, transitions: [] }],
    ['more than 1000 edges', { ...graph, transitions: Array.from({ length: 1001 }, () => edge(STATUS, AGENT)) }],
    ['a status that is not an id', { ...graph, transitions: [edge('open', AGENT)] }],
    ['a team that is not an id', { ...graph, transitions: [edge(STATUS, AGENT, { conditions: { teamIds: ['mesa'] } })] }],
    ['more than 100 teams in one edge', { ...graph, transitions: [edge(STATUS, AGENT, { conditions: { teamIds: Array.from({ length: 101 }, () => TEAM) } })] }],
    ['a role that does not exist', { ...graph, transitions: [edge(STATUS, AGENT, { conditions: { minimumRole: 'OWNER' } })] }],
    ['a validator that does not exist', { ...graph, transitions: [edge(STATUS, AGENT, { validators: ['RESOLUTION_NOTE'] })] }],
  ] as const)('refuses %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions`, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['CONCURRENT_MODIFICATION', 409],
    ['SOLVED_TRANSITION_REQUIRES_VALIDATOR', 422],
    ['REOPEN_STATUS_NOT_REFERENCED', 422],
    ['TRANSITION_STATUS_NOT_AVAILABLE', 422],
    ['INVALID_WORKFLOW_DATA', 422],
    ['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 403],
  ] as const)('forwards %s with its status, so the panel can show the conflict or say why in words', async (code, status) => {
    api.stub('POST', versions, { status, code });
    const response = await mutate(jar, 'POST', `/api/products/${PRODUCT}/workflow-versions`, graph);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('what a product administrator configures', () => {
  const cases = [
    ['creates a team', 'POST', `/api/products/${PRODUCT}/teams`, { name: 'Mesa de ayuda', level: 1 }, `/v1/products/${PRODUCT}/teams`, 201, { id: TEAM }],
    ['changes the level of a team', 'PUT', `/api/teams/${TEAM}/level`, { level: 2 }, `/v1/teams/${TEAM}/level`, 204, undefined],
    ['renames a team', 'PUT', `/api/teams/${TEAM}/name`, { name: 'Soporte N2' }, `/v1/teams/${TEAM}/name`, 204, undefined],
    ['renames a product', 'PUT', `/api/products/${PRODUCT}/name`, { name: 'iBuilder Cloud' }, `/v1/products/${PRODUCT}/name`, 204, undefined],
    ['adds a member to a team', 'POST', `/api/teams/${TEAM}/members`, { agentId: AGENT }, `/v1/teams/${TEAM}/members`, 204, undefined],
    ['removes a member from a team', 'DELETE', `/api/teams/${TEAM}/members/${AGENT}`, undefined, `/v1/teams/${TEAM}/members/${AGENT}`, 204, undefined],
    ['adds a status', 'POST', `/api/products/${PRODUCT}/statuses`, { name: 'Esperando proveedor', category: 'ON_HOLD' }, `/v1/products/${PRODUCT}/statuses`, 201, { id: STATUS }],
    ['renames a status', 'PUT', `/api/products/${PRODUCT}/statuses/${STATUS}/name`, { name: 'En revisión' }, `/v1/products/${PRODUCT}/statuses/${STATUS}/name`, 204, undefined],
    ['archives a status', 'POST', `/api/products/${PRODUCT}/statuses/${STATUS}/archive`, undefined, `/v1/products/${PRODUCT}/statuses/${STATUS}/archive`, 204, undefined],
    ['sets the default new status', 'PUT', `/api/products/${PRODUCT}/default-new-status`, { statusId: STATUS }, `/v1/products/${PRODUCT}/default-new-status`, 204, undefined],
    ['adds a topic', 'POST', `/api/products/${PRODUCT}/topics`, { name: 'Facturación' }, `/v1/products/${PRODUCT}/topics`, 201, { id: TOPIC }],
    ['renames a topic', 'PUT', `/api/topics/${TOPIC}/name`, { name: 'Pagos' }, `/v1/topics/${TOPIC}/name`, 204, undefined],
    ['archives a topic', 'POST', `/api/topics/${TOPIC}/archive`, undefined, `/v1/topics/${TOPIC}/archive`, 204, undefined],
    ['adds a subtopic', 'POST', `/api/products/${PRODUCT}/topics`, { name: 'Acceso', parentTopicId: TOPIC }, `/v1/products/${PRODUCT}/topics`, 201, { id: TOPIC }],
    ['restores a topic', 'POST', `/api/topics/${TOPIC}/restore`, undefined, `/v1/topics/${TOPIC}/restore`, 204, undefined],
    ['moves a topic under another', 'PUT', `/api/topics/${TOPIC}/parent`, { parentTopicId: PRODUCT }, `/v1/topics/${TOPIC}/parent`, 204, undefined],
    ['moves a topic to the root', 'PUT', `/api/topics/${TOPIC}/parent`, { parentTopicId: null }, `/v1/topics/${TOPIC}/parent`, 204, undefined],
    [
      'configures how customers are verified',
      'PUT',
      `/api/products/${PRODUCT}/customer-identity`,
      { issuer: 'https://acme.test', jwksUri: 'https://acme.test/.well-known/jwks.json', algorithms: ['ES256'] },
      `/v1/products/${PRODUCT}/customer-identity`,
      204,
      undefined,
    ],
    [
      'configure the customer identity with public keys and the allowed origins of the widget (ADR-0044)',
      'PUT',
      `/api/products/${PRODUCT}/customer-identity`,
      { issuer: 'https://acme.test', publicKeys: [{ kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: 'AAAA' }], algorithms: ['EdDSA'], allowedOrigins: ['https://app.acme.test'] },
      `/v1/products/${PRODUCT}/customer-identity`,
      204,
      undefined,
    ],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each(cases.filter(([, , , body]) => body !== undefined))('%s: refuses a body with a field it does not know, without asking the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, { ...body, extra: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['a team with no name', 'POST', `/api/products/${PRODUCT}/teams`, { name: '', level: 1 }],
    ['a team name over 100 characters', 'POST', `/api/products/${PRODUCT}/teams`, { name: 'x'.repeat(101), level: 1 }],
    ['a level of zero', 'POST', `/api/products/${PRODUCT}/teams`, { name: 'Mesa', level: 0 }],
    ['a level that is not whole', 'PUT', `/api/teams/${TEAM}/level`, { level: 1.5 }],
    ['a member that is not an id', 'POST', `/api/teams/${TEAM}/members`, { agentId: 'ada' }],
    ['a category that does not exist', 'POST', `/api/products/${PRODUCT}/statuses`, { name: 'Hecho', category: 'DONE' }],
    ['a status name over 100 characters', 'PUT', `/api/products/${PRODUCT}/statuses/${STATUS}/name`, { name: 'x'.repeat(101) }],
    ['a topic with no name', 'POST', `/api/products/${PRODUCT}/topics`, { name: '' }],
    ['a parent topic that is not an id', 'POST', `/api/products/${PRODUCT}/topics`, { name: 'Acceso', parentTopicId: 'Mobile' }],
    ['a move without a parent', 'PUT', `/api/topics/${TOPIC}/parent`, {}],
    ['a move to a parent that is not an id', 'PUT', `/api/topics/${TOPIC}/parent`, { parentTopicId: 'Mobile' }],
    ['a restore of a topic that is not an id', 'POST', '/api/topics/not-an-id/restore', undefined],
    ['an algorithm that is not allowed', 'PUT', `/api/products/${PRODUCT}/customer-identity`, { issuer: 'https://a.test', jwksUri: 'https://a.test/jwks', algorithms: ['HS256'] }],
    ['no algorithms when the list is given', 'PUT', `/api/products/${PRODUCT}/customer-identity`, { issuer: 'https://a.test', jwksUri: 'https://a.test/jwks', algorithms: [] }],
    ['an issuer over 255 characters', 'PUT', `/api/products/${PRODUCT}/customer-identity`, { issuer: 'x'.repeat(256), jwksUri: 'https://a.test/jwks' }],
    ['a team id that is not an id', 'PUT', '/api/teams/not-an-id/level', { level: 2 }],
    ['a team name over 100 characters', 'PUT', `/api/teams/${TEAM}/name`, { name: 'x'.repeat(101) }],
    ['a blank product name', 'PUT', `/api/products/${PRODUCT}/name`, { name: '' }],
    ['a product that is not an id in a rename', 'PUT', '/api/products/iBuilder/name', { name: 'iBuilder Cloud' }],
    ['an agent id that is not an id', 'DELETE', `/api/teams/${TEAM}/members/ada`, undefined],
  ] as const)('refuses %s before it reaches the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 403, 'POST', `/api/products/${PRODUCT}/topics`, { name: 'Pagos' }, `/v1/products/${PRODUCT}/topics`],
    ['STATUS_NAME_TAKEN', 409, 'POST', `/api/products/${PRODUCT}/statuses`, { name: 'Nuevo', category: 'NEW' }, `/v1/products/${PRODUCT}/statuses`],
    ['STATUS_REFERENCED_BY_WORKFLOW', 409, 'POST', `/api/products/${PRODUCT}/statuses/${STATUS}/archive`, undefined, `/v1/products/${PRODUCT}/statuses/${STATUS}/archive`],
    ['HELP_DESK_ALREADY_EXISTS', 409, 'POST', `/api/products/${PRODUCT}/teams`, { name: 'Otra', level: 1 }, `/v1/products/${PRODUCT}/teams`],
    ['MEMBER_NOT_IN_PRODUCT', 422, 'POST', `/api/teams/${TEAM}/members`, { agentId: AGENT }, `/v1/teams/${TEAM}/members`],
    ['CUSTOMER_ISSUER_TAKEN', 409, 'PUT', `/api/products/${PRODUCT}/customer-identity`, { issuer: 'https://a.test', jwksUri: 'https://a.test/jwks' }, `/v1/products/${PRODUCT}/customer-identity`],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status, method, path, body, apiPath) => {
    api.stub(method, apiPath, { status, code });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it('needs the CSRF header like every mutating route', async () => {
    const response = await send(jar, `/api/topics/${TOPIC}/archive`, { method: 'POST' });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  describe('reading the product', () => {
    it('answers its name, prefix and how it verifies customers, and drops anything else the API might add: never the address of the keys', async () => {
      api.stub('GET', `/v1/products/${PRODUCT}`, {
        status: 200,
        body: {
          id: PRODUCT,
          name: 'iBuilder',
          prefix: 'IBU',
          active: true,
          customerIdentity: { issuer: 'https://acme.test', keySource: 'JWKS', jwksHost: 'acme.test', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: ['https://app.acme.test'], jwksUri: 'https://acme.test/jwks?token=secret', publicKeys: [{ x: 'material' }] },
          secret: 'x',
        },
      });
      const response = await send(jar, `/api/products/${PRODUCT}`);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({
        id: PRODUCT,
        name: 'iBuilder',
        prefix: 'IBU',
        active: true,
        customerIdentity: { issuer: 'https://acme.test', keySource: 'JWKS', jwksHost: 'acme.test', publicKeyIds: [], algorithms: ['ES256'], allowedOrigins: ['https://app.acme.test'] },
      }); // never the URL of the keys, nor the material of a key (ADR-0044)
    });

    it('answers null when the product verifies no customers or the agent may not read it', async () => {
      api.stub('GET', `/v1/products/${PRODUCT}`, { status: 200, body: { id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null } });
      expect(await (await send(jar, `/api/products/${PRODUCT}`)).json()).toMatchObject({ customerIdentity: null });
    });

    it('refuses an id that is not an id, and forwards a product that does not exist', async () => {
      expect((await send(jar, '/api/products/not-an-id')).status).toBe(422);
      api.stub('GET', `/v1/products/${PRODUCT}`, { status: 404, code: 'PRODUCT_NOT_FOUND' });
      const response = await send(jar, `/api/products/${PRODUCT}`);
      expect(response.status).toBe(404);
      expect(await response.json()).toMatchObject({ data: { code: 'PRODUCT_NOT_FOUND' } });
    });
  });
});

describe('the companies', () => {
  it('lists every company, following the cursors, as { items }', async () => {
    api.stub('GET', '/v1/companies?limit=100', { status: 200, body: { items: [{ id: COMPANY, name: 'Acme', domains: ['acme.test'] }], nextCursor: 'p2' } });
    api.stub('GET', '/v1/companies?limit=100&cursor=p2', { status: 200, body: { items: [{ id: CONTACT, name: 'Globex', domains: [] }], nextCursor: null } });
    const response = await send(jar, '/api/companies');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [
        { id: COMPANY, name: 'Acme', domains: ['acme.test'] },
        { id: CONTACT, name: 'Globex', domains: [] },
      ],
    });
    expect(callTo('GET', '/v1/companies?limit=100')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards the refusal of the API when the agent has no role anywhere', async () => {
    api.stub('GET', '/v1/companies?limit=100', { status: 403, code: 'COMPANY_ADMINISTRATION_NOT_ALLOWED' });
    const response = await send(jar, '/api/companies');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'COMPANY_ADMINISTRATION_NOT_ALLOWED' } });
  });

  const cases = [
    ['creates a company', 'POST', '/api/companies', { name: 'Acme' }, '/v1/companies', 201, { id: COMPANY }],
    ['renames a company', 'PUT', `/api/companies/${COMPANY}/name`, { name: 'Acme SA' }, `/v1/companies/${COMPANY}/name`, 204, undefined],
    ['removes a domain from a company', 'DELETE', `/api/companies/${COMPANY}/domains/acme.test`, undefined, `/v1/companies/${COMPANY}/domains/acme.test`, 204, undefined],
    ['adds a domain to a company', 'POST', `/api/companies/${COMPANY}/domains`, { domain: 'acme.test' }, `/v1/companies/${COMPANY}/domains`, 204, undefined],
    ['links the customer of a ticket to a company', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: COMPANY }, `/v1/tickets/${TICKET}/customer-company`, 204, undefined],
    ['links the customer and the other open tickets', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: COMPANY, includeOtherOpenTickets: true }, `/v1/tickets/${TICKET}/customer-company`, 204, undefined],
    ['takes the customer of a ticket out of their company', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: null }, `/v1/tickets/${TICKET}/customer-company`, 204, undefined],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each(cases.filter(([, , , body]) => body !== undefined))('%s: refuses a body with a field it does not know, without asking the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, { ...body, extra: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['a company with no name', 'POST', '/api/companies', { name: '' }],
    ['a company name over 200 characters', 'POST', '/api/companies', { name: 'x'.repeat(201) }],
    ['a domain with nothing in it', 'POST', `/api/companies/${COMPANY}/domains`, { domain: '' }],
    ['a domain over 512 characters', 'POST', `/api/companies/${COMPANY}/domains`, { domain: 'x'.repeat(513) }],
    ['a company that is not an id', 'POST', '/api/companies/acme/domains', { domain: 'acme.test' }],
    ['a removal of a domain from a company that is not an id', 'DELETE', '/api/companies/acme/domains/acme.test', undefined],
    ['a rename with no name', 'PUT', `/api/companies/${COMPANY}/name`, {}],
    ['a rename to a name over 200 characters', 'PUT', `/api/companies/${COMPANY}/name`, { name: 'x'.repeat(201) }],
    ['a rename of a company that is not an id', 'PUT', '/api/companies/acme/name', { name: 'Acme' }],
    ['a company in the link that is not an id', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: 'acme' }],
    ['no company in the link', 'PUT', `/api/tickets/${TICKET}/customer-company`, {}],
    ['an include flag that is not a boolean', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: COMPANY, includeOtherOpenTickets: 'yes' }],
    ['a contact in the link: the customer is the ticket\'s', 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: null, contactId: CONTACT }],
    ['a ticket that is not an id', 'PUT', '/api/tickets/jane/customer-company', { companyId: null }],
  ] as const)('refuses %s before it reaches the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['COMPANY_ADMINISTRATION_NOT_ALLOWED', 403, 'POST', '/api/companies', { name: 'Acme' }, '/v1/companies'],
    ['COMPANY_NAME_TAKEN', 409, 'POST', '/api/companies', { name: 'Acme' }, '/v1/companies'],
    ['COMPANY_NOT_FOUND', 404, 'DELETE', `/api/companies/${COMPANY}/domains/acme.test`, undefined, `/v1/companies/${COMPANY}/domains/acme.test`],
    ['COMPANY_NAME_TAKEN', 409, 'PUT', `/api/companies/${COMPANY}/name`, { name: 'Acme' }, `/v1/companies/${COMPANY}/name`],
    ['COMPANY_DOMAIN_TAKEN', 409, 'POST', `/api/companies/${COMPANY}/domains`, { domain: 'acme.test' }, `/v1/companies/${COMPANY}/domains`],
    ['FREE_EMAIL_DOMAIN_NOT_ALLOWED', 422, 'POST', `/api/companies/${COMPANY}/domains`, { domain: 'gmail.com' }, `/v1/companies/${COMPANY}/domains`],
    ['CUSTOMER_COMPANY_LINK_NOT_ALLOWED', 403, 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: COMPANY }, `/v1/tickets/${TICKET}/customer-company`],
    ['COMPANY_NOT_FOUND', 404, 'PUT', `/api/tickets/${TICKET}/customer-company`, { companyId: COMPANY }, `/v1/tickets/${TICKET}/customer-company`],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status, method, path, body, apiPath) => {
    api.stub(method, apiPath, { status, code });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('the other open tickets of the customer of a ticket (ADR-0041)', () => {
  it('counts them through the API and answers the count as it is', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/customer-open-tickets`, { status: 200, body: { count: 3 } });
    const response = await send(jar, `/api/tickets/${TICKET}/customer-open-tickets`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ count: 3 });
    expect(callTo('GET', `/v1/tickets/${TICKET}/customer-open-tickets`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a ticket that is not an id without asking the API', async () => {
    expect((await send(jar, '/api/tickets/jane/customer-open-tickets')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of the API with its code', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/customer-open-tickets`, { status: 403, code: 'CUSTOMER_COMPANY_LINK_NOT_ALLOWED' });
    const response = await send(jar, `/api/tickets/${TICKET}/customer-open-tickets`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'CUSTOMER_COMPANY_LINK_NOT_ALLOWED' } });
  });
});

describe('the participants of a ticket (ADR-0127)', () => {
  it('reads them through the API and answers them as they are, never cached', async () => {
    const body = { count: 2, participants: [{ address: 'bob@acme.example.com', contactId: CONTACT, displayName: 'Bob' }, { address: 'carol@supplier.example.org' }] };
    api.stub('GET', `/v1/tickets/${TICKET}/participants`, { status: 200, body });
    const response = await send(jar, `/api/tickets/${TICKET}/participants`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(body);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(callTo('GET', `/v1/tickets/${TICKET}/participants`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('keeps a count-only answer without participants', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/participants`, { status: 200, body: { count: 3 } });
    expect(await (await send(jar, `/api/tickets/${TICKET}/participants`)).json()).toEqual({ count: 3 });
  });

  // ADR-0141 §4, §8: the help desk adds and removes people in copy; the API answers the same view, and decides who may and which addresses.
  it('changes the copy through the API and answers the view it gives back, never cached', async () => {
    const view = { count: 2, participants: [{ address: 'bob@acme.example.com' }, { address: 'ana@acme.example.com' }] };
    api.stub('PATCH', `/v1/tickets/${TICKET}/participants`, { status: 200, body: view });
    const response = await mutate(jar, 'PATCH', `/api/tickets/${TICKET}/participants`, { add: ['ana@acme.example.com'], remove: ['old@acme.example.com'] });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(view);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(callTo('PATCH', `/v1/tickets/${TICKET}/participants`)?.body).toEqual({ add: ['ana@acme.example.com'], remove: ['old@acme.example.com'] });
  });

  it('forwards the refusals of the API with their code, and refuses a malformed body or ticket before asking it', async () => {
    api.stub('PATCH', `/v1/tickets/${TICKET}/participants`, { status: 403, code: 'PARTICIPANT_CHANGE_NOT_ALLOWED' });
    const refused = await mutate(jar, 'PATCH', `/api/tickets/${TICKET}/participants`, { add: ['ana@acme.example.com'] });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'PARTICIPANT_CHANGE_NOT_ALLOWED' } });
    api.calls.length = 0;
    expect((await mutate(jar, 'PATCH', `/api/tickets/${TICKET}/participants`, { add: 'ana@acme.example.com' })).status).toBe(422);
    expect((await mutate(jar, 'PATCH', `/api/tickets/${TICKET}/participants`, { address: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'PATCH', '/api/tickets/jane/participants', { add: [] })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses a ticket that is not an id without asking the API, and forwards the refusal of the API with its code', async () => {
    expect((await send(jar, '/api/tickets/jane/participants')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
    api.stub('GET', `/v1/tickets/${TICKET}/participants`, { status: 404, code: 'TICKET_NOT_FOUND' });
    const response = await send(jar, `/api/tickets/${TICKET}/participants`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_NOT_FOUND' } });
  });
});

describe('a domain that needs percent-encoding in the address (the SDK encodes it once, not twice)', () => {
  it('reaches the API as the domain the agent typed, not with its escapes escaped again', async () => {
    const apiPath = `/v1/companies/${COMPANY}/domains/m%C3%BCnchen.example.com`;
    api.stub('DELETE', apiPath, { status: 204 });
    const response = await mutate(jar, 'DELETE', `/api/companies/${COMPANY}/domains/${encodeURIComponent('münchen.example.com')}`, undefined);
    expect(response.status).toBe(204);
    expect(callTo('DELETE', apiPath)).toBeDefined();
    expect(api.calls.map((call) => call.path).filter((path) => path.includes('%25'))).toEqual([]);
  });
});

describe('the platform: products, agents and API keys', () => {
  it('lists every product for the platform admin, following the cursors, as { items }', async () => {
    api.stub('GET', '/v1/products?limit=100', { status: 200, body: { items: [{ id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true, customerIdentity: null }], nextCursor: 'p2' } });
    api.stub('GET', '/v1/products?limit=100&cursor=p2', { status: 200, body: { items: [{ id: OTHER_PRODUCT, name: 'Alfa', prefix: 'ALF', active: true, customerIdentity: null }], nextCursor: null } });
    const response = await send(jar, '/api/platform/products');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [
        { id: PRODUCT, name: 'iBuilder', prefix: 'IBU', active: true },
        { id: OTHER_PRODUCT, name: 'Alfa', prefix: 'ALF', active: true },
      ],
    });
  });

  it('forwards the refusal of an image removal with its code, so the panel says why', async () => {
    api.stub('DELETE', `/v1/agents/${AGENT}/avatar`, { status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await mutate(jar, 'DELETE', `/api/agents/${AGENT}/avatar`, { reason: 'OTHER' });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });

  it('forwards the refusal when the caller is not a platform admin', async () => {
    api.stub('GET', '/v1/products?limit=100', { status: 403, code: 'INSUFFICIENT_ROLE' });
    const response = await send(jar, '/api/platform/products');
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });

  describe('reading a page', () => {
    it.each([
      ['agents', `/api/agents?productId=${PRODUCT}&limit=30&cursor=c1`, `/v1/agents?productId=${PRODUCT}&limit=30&cursor=c1`],
      ['agents with no filter', '/api/agents', '/v1/agents'],
      ['the people of a product in Dojo (ADR-0170 §9)', `/api/agents?productId=${PRODUCT}&application=KNOWLEDGE`, `/v1/agents?productId=${PRODUCT}&application=KNOWLEDGE`],
      ['API keys', `/api/api-keys?productId=${PRODUCT}&limit=30`, `/v1/api-keys?productId=${PRODUCT}&limit=30`],
      ['API keys with no filter', '/api/api-keys', '/v1/api-keys'],
    ])('%s: the API gets the filters and the cursor as the agent sent them, and the page comes back as it is', async (_label, path, apiPath) => {
      const page = { items: [{ id: AGENT }], nextCursor: 'c2' };
      api.stub('GET', apiPath, { status: 200, body: page });
      const response = await send(jar, path);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual(page);
      expect(callTo('GET', apiPath)?.headers.authorization).toMatch(/^Bearer /);
    });

    it.each(['/api/agents?application=ACADEMY', '/api/api-keys?application=KNOWLEDGE', '/api/agents?productId=not-an-id', '/api/agents?surprise=1', '/api/agents?limit=0', '/api/api-keys?limit=101', '/api/api-keys?cursor='])('refuses %s before it reaches the API', async (path) => {
      const response = await send(jar, path);
      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
      expect(api.calls).toHaveLength(0);
    });
  });

  const cases = [
    ['registers an agent', 'POST', '/api/agents', { displayName: 'Barbara Liskov' }, '/v1/agents', 201, { id: AGENT }],
    ['registers an agent with an e-mail', 'POST', '/api/agents', { displayName: 'Barbara Liskov', email: 'barbara@example.test' }, '/v1/agents', 201, { id: AGENT }],
    ['links an identity', 'POST', `/api/agents/${AGENT}/identities`, { provider: 'dev-idp', subject: 'barbara' }, `/v1/agents/${AGENT}/identities`, 204, undefined],
    ['grants a role in a product', 'PUT', `/api/agents/${AGENT}/roles/${PRODUCT}`, { role: 'SUPERVISOR' }, `/v1/agents/${AGENT}/roles/${PRODUCT}`, 204, undefined],
    ['revokes a role in a product', 'DELETE', `/api/agents/${AGENT}/roles/${PRODUCT}`, undefined, `/v1/agents/${AGENT}/roles/${PRODUCT}`, 204, undefined],
    ['grants a role in Dojo', 'PUT', `/api/agents/${AGENT}/knowledge-roles/${PRODUCT}`, { role: 'EDITOR' }, `/v1/agents/${AGENT}/knowledge-roles/${PRODUCT}`, 204, undefined],
    ['revokes a role in Dojo', 'DELETE', `/api/agents/${AGENT}/knowledge-roles/${PRODUCT}`, undefined, `/v1/agents/${AGENT}/knowledge-roles/${PRODUCT}`, 204, undefined],
    ['grants the role Publicador', 'PUT', `/api/agents/${AGENT}/bulletin-publisher`, undefined, `/v1/agents/${AGENT}/bulletin-publisher`, 204, undefined],
    ['revokes the role Publicador', 'DELETE', `/api/agents/${AGENT}/bulletin-publisher`, undefined, `/v1/agents/${AGENT}/bulletin-publisher`, 204, undefined],
    ['names who attends the personal data requests (ADR-0191 §2)', 'PUT', `/api/agents/${AGENT}/privacy-officer`, undefined, `/v1/agents/${AGENT}/privacy-officer`, 204, undefined],
    ['takes that permission away', 'DELETE', `/api/agents/${AGENT}/privacy-officer`, undefined, `/v1/agents/${AGENT}/privacy-officer`, 204, undefined],
    ['marks a platform admin', 'PUT', `/api/agents/${AGENT}/platform-admin`, undefined, `/v1/agents/${AGENT}/platform-admin`, 204, undefined],
    ['unmarks a platform admin', 'DELETE', `/api/agents/${AGENT}/platform-admin`, undefined, `/v1/agents/${AGENT}/platform-admin`, 204, undefined],
    ['deactivates an agent', 'POST', `/api/agents/${AGENT}/deactivation`, undefined, `/v1/agents/${AGENT}/deactivation`, 204, undefined],
    ['reactivates an agent', 'POST', `/api/agents/${AGENT}/reactivation`, undefined, `/v1/agents/${AGENT}/reactivation`, 204, undefined],
    ['removes the image of another agent with a reason (ADR-0102 §2.10)', 'DELETE', `/api/agents/${AGENT}/avatar`, { reason: 'INAPPROPRIATE' }, `/v1/agents/${AGENT}/avatar`, 204, undefined],
    ['revokes an API key', 'POST', `/api/api-keys/${KEY}/revocation`, undefined, `/v1/api-keys/${KEY}/revocation`, 204, undefined],
    ['creates an API key', 'POST', '/api/api-keys', { label: 'Backoffice', productId: PRODUCT, scopes: ['tickets:create', 'tickets:read'] }, '/v1/api-keys', 201, { id: KEY, key: 'tsk_abc_secret' }],
    ['creates a product whose creator becomes its owner', 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }, '/v1/products', 201, { id: PRODUCT }],
    ['creates a product without its creator in it', 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: false }, '/v1/products', 201, { id: PRODUCT }],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it('never lets a browser or a proxy keep the secret of a new API key', async () => {
    api.stub('POST', '/v1/api-keys', { status: 201, body: { id: KEY, key: 'tsk_abc_secret' } });
    const response = await mutate(jar, 'POST', '/api/api-keys', { label: 'Backoffice', productId: PRODUCT, scopes: ['tickets:create'] });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it.each(cases.filter(([, , , body]) => body !== undefined))('%s: refuses a body with a field it does not know, without asking the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, { ...body, extra: true });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['an agent with no name', 'POST', '/api/agents', { displayName: '' }],
    ['an agent name over 255 characters', 'POST', '/api/agents', { displayName: 'x'.repeat(256) }],
    ['an e-mail address over 255 characters', 'POST', '/api/agents', { displayName: 'Ada', email: `${'x'.repeat(250)}@example.test` }],
    ['an empty e-mail address', 'POST', '/api/agents', { displayName: 'Ada', email: '' }],
    ['an identity with no provider', 'POST', `/api/agents/${AGENT}/identities`, { provider: '', subject: 'x' }],
    ['an identity provider over 32 characters', 'POST', `/api/agents/${AGENT}/identities`, { provider: 'x'.repeat(33), subject: 'x' }],
    ['an identity subject over 255 characters', 'POST', `/api/agents/${AGENT}/identities`, { provider: 'dev-idp', subject: 'x'.repeat(256) }],
    ['a role of Desk given in Dojo', 'PUT', `/api/agents/${AGENT}/knowledge-roles/${PRODUCT}`, { role: 'SUPERVISOR' }],
    ['an agent that is not an id, to make Publicador', 'PUT', '/api/agents/ada/bulletin-publisher', undefined],
    ['an agent that is not an id, to attend the personal data requests', 'PUT', '/api/agents/ada/privacy-officer', undefined],
    ['a role that does not exist', 'PUT', `/api/agents/${AGENT}/roles/${PRODUCT}`, { role: 'OWNER' }],
    ['an agent that is not an id', 'POST', '/api/agents/ada/deactivation', undefined],
    ['an agent that is not an id, to reactivate', 'POST', '/api/agents/ada/reactivation', undefined],
    ['an image removal without a reason', 'DELETE', `/api/agents/${AGENT}/avatar`, {}],
    ['an image removal with a reason outside the closed set', 'DELETE', `/api/agents/${AGENT}/avatar`, { reason: 'she is rude' }],
    ['an image removal of an agent that is not an id', 'DELETE', '/api/agents/ada/avatar', { reason: 'OTHER' }],
    ['a product that is not an id in the role path', 'DELETE', `/api/agents/${AGENT}/roles/iBuilder`, undefined],
    ['a key with no label', 'POST', '/api/api-keys', { label: '', productId: PRODUCT, scopes: ['tickets:create'] }],
    ['a key label over 100 characters', 'POST', '/api/api-keys', { label: 'x'.repeat(101), productId: PRODUCT, scopes: ['tickets:create'] }],
    ['a key with no scopes', 'POST', '/api/api-keys', { label: 'k', productId: PRODUCT, scopes: [] }],
    ['a key with the same scope twice', 'POST', '/api/api-keys', { label: 'k', productId: PRODUCT, scopes: ['tickets:create', 'tickets:create'] }],
    ['a key with a scope that does not exist', 'POST', '/api/api-keys', { label: 'k', productId: PRODUCT, scopes: ['tickets:delete'] }],
    ['a key with a product that is not an id', 'POST', '/api/api-keys', { label: 'k', productId: 'iBuilder', scopes: ['tickets:create'] }],
    ['a key id that is not an id', 'POST', '/api/api-keys/key/revocation', undefined],
    ['a product with no name', 'POST', '/api/products', { name: '  ', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }],
    ['a product without a time zone', 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', ownerMembership: true }],
    ['a product name over 100 characters', 'POST', '/api/products', { name: 'x'.repeat(101), prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }],
    ['a prefix in lowercase', 'POST', '/api/products', { name: 'Billing', prefix: 'bil', timeZone: 'America/Santiago', ownerMembership: true }],
    ['a prefix of one letter', 'POST', '/api/products', { name: 'Billing', prefix: 'B', timeZone: 'America/Santiago', ownerMembership: true }],
    ['a prefix of six letters', 'POST', '/api/products', { name: 'Billing', prefix: 'BILLIN', timeZone: 'America/Santiago', ownerMembership: true }],
    ['a product without the owner choice', 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago' }],
    ['an owner choice that is not a yes or a no', 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: 'yes' }],
  ] as const)('refuses %s before it reaches the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['SELF_ADMINISTRATION_NOT_ALLOWED', 403, 'POST', `/api/agents/${AGENT}/deactivation`, undefined, `/v1/agents/${AGENT}/deactivation`],
    ['IDENTITY_ALREADY_LINKED', 409, 'POST', `/api/agents/${AGENT}/identities`, { provider: 'dev-idp', subject: 'barbara' }, `/v1/agents/${AGENT}/identities`],
    ['MEMBERSHIP_NOT_FOUND', 404, 'DELETE', `/api/agents/${AGENT}/roles/${PRODUCT}`, undefined, `/v1/agents/${AGENT}/roles/${PRODUCT}`],
    ['LAST_PLATFORM_ADMIN', 409, 'DELETE', `/api/agents/${AGENT}/platform-admin`, undefined, `/v1/agents/${AGENT}/platform-admin`],
    ['INSUFFICIENT_ROLE', 403, 'POST', '/api/api-keys', { label: 'k', productId: PRODUCT, scopes: ['tickets:create'] }, '/v1/api-keys'],
    ['API_KEY_NOT_FOUND', 404, 'POST', `/api/api-keys/${KEY}/revocation`, undefined, `/v1/api-keys/${KEY}/revocation`],
    ['PRODUCT_PREFIX_TAKEN', 409, 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }, '/v1/products'],
    ['PRODUCT_ADMINISTRATION_NOT_ALLOWED', 403, 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }, '/v1/products'],
    ['PRODUCT_OWNER_UNAVAILABLE', 409, 'POST', '/api/products', { name: 'Billing', prefix: 'BIL', timeZone: 'America/Santiago', ownerMembership: true }, '/v1/products'],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status, method, path, body, apiPath) => {
    api.stub(method, apiPath, { status, code });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('the identity providers of the organization (ADR-0046)', () => {
  const provider = {
    id: PROVIDER,
    slug: 'entra',
    kind: 'OIDC',
    displayName: 'Entra ID',
    managedBy: 'TENANT',
    enabled: true,
    issuer: 'https://login.example.com/tenant/v2.0',
    jwksUri: 'https://login.example.com/keys',
    ssoUrl: null,
    createdAt: '2026-10-10T10:00:00.000Z',
    clientAuthMethod: 'private_key_jwt',
    keySetUrl: 'https://api.example.com/v1/auth/oidc/default/entra/jwks',
    clientKeys: [{ kid: KID, createdAt: '2026-10-10T10:00:00.000Z', certificateExpiresAt: '2028-10-09T10:00:00.000Z', signing: true, signsFrom: '2026-10-10T10:00:00.000Z' }],
  };

  it('lists them as the API does (the public key set URL included, from the API)', async () => {
    api.stub('GET', '/v1/identity-providers', { status: 200, body: { items: [provider] } });
    const response = await send(jar, '/api/identity-providers');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [provider] });
    expect(callTo('GET', '/v1/identity-providers')?.headers.authorization).toMatch(/^Bearer /);
  });

  const created = { kind: 'OIDC', slug: 'entra', displayName: 'Entra ID', issuer: 'https://login.example.com/tenant/v2.0', clientId: 'tasuke', clientAuthMethod: 'client_secret_post', clientSecret: 's3cret', redirectUris: ['https://desk.example.com/auth/oidc/callback'], allowedDomains: ['example.com'], jit: { enabled: true, allowedDomains: ['example.com'] } };
  const cases = [
    ['creates a provider with its write-only secret', 'POST', '/api/identity-providers', created, '/v1/identity-providers', 201, { id: PROVIDER }],
    ['creates a bridge', 'POST', '/api/identity-providers', { kind: 'BRIDGE', slug: 'backoffice', displayName: 'Backoffice', issuer: 'https://app.example.com', jwksUri: 'https://app.example.com/jwks', ssoUrl: 'https://app.example.com/tasuke/sso' }, '/v1/identity-providers', 201, { id: PROVIDER }],
    ['edits a provider and keeps the stored secret when none is sent', 'PUT', `/api/identity-providers/${PROVIDER}`, { displayName: 'Entra', redirectUris: ['https://desk.example.com/auth/oidc/callback'], jit: { enabled: false, allowedDomains: [] } }, `/v1/identity-providers/${PROVIDER}`, 204, undefined],
    ['enables a provider', 'PUT', `/api/identity-providers/${PROVIDER}/enabled`, undefined, `/v1/identity-providers/${PROVIDER}/enabled`, 204, undefined],
    ['disables a provider', 'DELETE', `/api/identity-providers/${PROVIDER}/enabled`, undefined, `/v1/identity-providers/${PROVIDER}/enabled`, 204, undefined],
    ['deletes a provider', 'DELETE', `/api/identity-providers/${PROVIDER}`, undefined, `/v1/identity-providers/${PROVIDER}`, 204, undefined],
    ['rotates the client key', 'POST', `/api/identity-providers/${PROVIDER}/client-keys`, undefined, `/v1/identity-providers/${PROVIDER}/client-keys`, 201, { kid: KID }],
    ['removes a client key', 'DELETE', `/api/identity-providers/${PROVIDER}/client-keys/${KID}`, undefined, `/v1/identity-providers/${PROVIDER}/client-keys/${KID}`, 204, undefined],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it('hands over the certificate of a client key as a PEM file named after its kid', async () => {
    const pem = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n';
    api.stub('GET', `/v1/identity-providers/${PROVIDER}/client-keys/${KID}/certificate`, { status: 200, body: pem, contentType: 'application/x-pem-file' });
    const response = await send(jar, `/api/identity-providers/${PROVIDER}/client-keys/${KID}/certificate`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('application/x-pem-file');
    expect(response.headers.get('content-disposition')).toBe(`attachment; filename="${KID}.pem"`);
    expect(await response.text()).toBe(pem);
  });

  it.each([
    ['a kind that does not exist', 'POST', '/api/identity-providers', { ...created, kind: 'SAML' }],
    ['a slug that is not one', 'POST', '/api/identity-providers', { ...created, slug: 'Entra ID' }],
    ['a name over 100 characters', 'POST', '/api/identity-providers', { ...created, displayName: 'x'.repeat(101) }],
    ['an empty secret', 'POST', '/api/identity-providers', { ...created, clientSecret: '' }],
    ['a client authentication that does not exist', 'POST', '/api/identity-providers', { ...created, clientAuthMethod: 'none' }],
    ['no return address', 'POST', '/api/identity-providers', { ...created, redirectUris: [] }],
    ['eleven return addresses', 'POST', '/api/identity-providers', { ...created, redirectUris: Array.from({ length: 11 }, (_, i) => `https://d${String(i)}.example.com/cb`) }],
    ['a JIT without its domains', 'POST', '/api/identity-providers', { ...created, jit: { enabled: true } }],
    ['a field it does not know', 'POST', '/api/identity-providers', { ...created, extra: true }],
    ['a change of kind on an edit', 'PUT', `/api/identity-providers/${PROVIDER}`, { displayName: 'Entra', kind: 'GOOGLE' }],
    ['an edit without a name', 'PUT', `/api/identity-providers/${PROVIDER}`, { clientId: 'x' }],
    ['a provider that is not an id', 'DELETE', '/api/identity-providers/entra/enabled', undefined],
    ['a kid that is not base64url', 'DELETE', `/api/identity-providers/${PROVIDER}/client-keys/a.b`, undefined],
  ] as const)('refuses %s before it reaches the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['LAST_ADMIN_SIGN_IN_PROVIDER', 409, 'DELETE', `/api/identity-providers/${PROVIDER}/enabled`, undefined, `/v1/identity-providers/${PROVIDER}/enabled`],
    ['IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT', 409, 'PUT', `/api/identity-providers/${PROVIDER}`, { displayName: 'x' }, `/v1/identity-providers/${PROVIDER}`],
    ['SECRET_SEALING_NOT_CONFIGURED', 409, 'POST', '/api/identity-providers', created, '/v1/identity-providers'],
    ['IDENTITY_PROVIDER_DISCOVERY_FAILED', 422, 'POST', '/api/identity-providers', created, '/v1/identity-providers'],
    ['CLIENT_KEY_IN_USE', 409, 'DELETE', `/api/identity-providers/${PROVIDER}/client-keys/${KID}`, undefined, `/v1/identity-providers/${PROVIDER}/client-keys/${KID}`],
    ['CLIENT_KEY_NOT_FOUND', 404, 'GET', `/api/identity-providers/${PROVIDER}/client-keys/${KID}/certificate`, undefined, `/v1/identity-providers/${PROVIDER}/client-keys/${KID}/certificate`],
  ] as const)('forwards %s with its status, so the panel can say why in words', async (code, status, method, path, body, apiPath) => {
    api.stub(method, apiPath, { status, code });
    const response = method === 'GET' ? await send(jar, path) : await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('the SLA of a product (ADR-0058, ADR-0059)', () => {
  const targets = (first: number, resolution: number) => ({ firstResponseMinutes: first, resolutionMinutes: resolution });
  const level = (take: number, resolve: number) => ({ takeMinutes: take, resolveMinutes: resolve });
  const day = [{ start: '09:00', end: '18:00' }];
  const sla = {
    enabled: true,
    pauseOnHold: false,
    measureFirstResponse: false,
    unmeasuredTakeTeamIds: ['00000000-0000-7000-8000-0000000000a2'],
    calendar: { timeZone: 'America/Santiago', weeklySchedule: { MONDAY: day, TUESDAY: day, WEDNESDAY: day, THURSDAY: day, FRIDAY: [{ start: '09:00', end: '24:00' }], SATURDAY: [], SUNDAY: [] }, holidays: ['2026-12-25'] },
    customerTargets: { URGENT: targets(60, 480), HIGH: targets(240, 1080), NORMAL: targets(480, 1620), LOW: targets(1080, 2700) },
    defaultLevelTargets: { URGENT: level(30, 240), HIGH: level(120, 540), NORMAL: level(240, 1080), LOW: level(540, 2160) },
    levelTargets: [{ level: 3, targets: { URGENT: level(15, 120), HIGH: level(60, 300), NORMAL: level(120, 600), LOW: level(240, 1200) } }],
  };

  it('reads it as the API answers it, for any agent with a role in the product', async () => {
    api.stub('GET', `/v1/products/${PRODUCT}/sla`, { status: 200, body: sla });
    const response = await send(jar, `/api/products/${PRODUCT}/sla`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(sla);
    expect(callTo('GET', `/v1/products/${PRODUCT}/sla`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('replaces it with the same request as the agent, and answers 204', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/sla`, { status: 204 });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, sla);
    expect(response.status).toBe(204);
    const call = callTo('PUT', `/v1/products/${PRODUCT}/sla`);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(sla);
  });

  it('replaces it without the teams without a take clock too, which the API reads as none (ADR-0136 §5)', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/sla`, { status: 204 });
    const withoutTeams = Object.fromEntries(Object.entries(sla).filter(([key]) => key !== 'unmeasuredTakeTeamIds'));
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, withoutTeams);
    expect(response.status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/sla`)?.body).toEqual(withoutTeams);
  });

  it('replaces it without the first-response switch too, which the API reads as on (ADR-0135 §1)', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/sla`, { status: 204 });
    const withoutSwitch = Object.fromEntries(Object.entries(sla).filter(([key]) => key !== 'measureFirstResponse'));
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, withoutSwitch);
    expect(response.status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/sla`)?.body).toEqual(withoutSwitch);
  });

  it.each([
    ['a field it does not know', { ...sla, extra: true }],
    ['a list of teams without a take clock that is not a list', { ...sla, unmeasuredTakeTeamIds: 'all' }],
    ['a team without a take clock that is not an id', { ...sla, unmeasuredTakeTeamIds: [7] }],
    ['a first-response switch that is not a boolean', { ...sla, measureFirstResponse: 'no' }],
    ['a target that is not whole minutes', { ...sla, customerTargets: { ...sla.customerTargets, URGENT: targets(1.5, 480) } }],
    ['a target of zero minutes', { ...sla, defaultLevelTargets: { ...sla.defaultLevelTargets, LOW: level(0, 60) } }],
    ['a target longer than a year', { ...sla, customerTargets: { ...sla.customerTargets, LOW: targets(60, 525_601) } }],
    ['a priority left out', { ...sla, customerTargets: { URGENT: targets(1, 1), HIGH: targets(1, 1), NORMAL: targets(1, 1) } }],
    ['a weekday that does not exist', { ...sla, calendar: { ...sla.calendar, weeklySchedule: { ...sla.calendar.weeklySchedule, FUNDAY: [] } } }],
    ['a time that is not HH:MM', { ...sla, calendar: { ...sla.calendar, weeklySchedule: { MONDAY: [{ start: '9am', end: '18:00' }] } } }],
    ['a holiday that is not a date', { ...sla, calendar: { ...sla.calendar, holidays: ['25/12/2026'] } }],
    ['a level row below level 2', { ...sla, levelTargets: [{ ...sla.levelTargets[0], level: 1 }] }],
    ['no calendar', { ...sla, calendar: undefined }],
  ])('refuses %s with VALIDATION_FAILED before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('names each malformed value with a JSON Pointer to it, the shape the panel maps to a section', async () => {
    const body = { ...sla, calendar: { ...sla.calendar, weeklySchedule: { ...sla.calendar.weeklySchedule, MONDAY: [{ start: '9am', end: '18:00' }] } }, customerTargets: { ...sla.customerTargets, URGENT: targets(0, 480) } };
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, body);
    expect(response.status).toBe(422);
    const answer = (await response.json()) as { data: { errors: unknown[] } };
    expect(answer.data).toEqual(SLA_VALIDATION_PROBLEM_BODY.data);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards INVALID_SLA_SETTINGS with the field and the problem it names, so the panel says it there', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/sla`, { status: 422, code: 'INVALID_SLA_SETTINGS', detail: 'Invalid SLA settings: calendar (OVERLAPPING_INTERVALS)', field: 'calendar', reason: 'OVERLAPPING_INTERVALS' });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, sla);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'INVALID_SLA_SETTINGS', detail: 'Invalid SLA settings: calendar (OVERLAPPING_INTERVALS)', field: 'calendar', reason: 'OVERLAPPING_INTERVALS' } });
  });

  it('forwards the refusal of an agent who does not administer the product', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/sla`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const response = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/sla`, sla);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
  });

  it('refuses a product that is not an id, and a write without the CSRF header', async () => {
    expect((await send(jar, '/api/products/acme/sla')).status).toBe(422);
    expect((await send(jar, `/api/products/${PRODUCT}/sla`, { method: 'PUT', body: JSON.stringify(sla), headers: { 'content-type': 'application/json' } })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each(['GET', 'PUT'])('%s without a session answers 401 and asks nothing of the API', async (method) => {
    const response = await fetch(`/api/products/${PRODUCT}/sla`, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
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
    ['GET', `/api/products/${PRODUCT}/workflow-versions`],
    ['POST', `/api/products/${PRODUCT}/workflow-versions`],
    ['POST', `/api/tickets/${TICKET}/notes`],
    ['PUT', `/api/tickets/${TICKET}/priority`],
    ['PUT', `/api/tickets/${TICKET}/topic`],
    ['GET', `/api/products/${PRODUCT}`],
    ['GET', '/api/companies'],
    ['GET', '/api/platform/products'],
    ['GET', '/api/agents'],
    ['POST', '/api/agents'],
    ['POST', `/api/agents/${AGENT}/deactivation`],
    ['POST', `/api/agents/${AGENT}/reactivation`],
    ['POST', `/api/agents/${AGENT}/identities`],
    ['PUT', `/api/agents/${AGENT}/roles/${PRODUCT}`],
    ['DELETE', `/api/agents/${AGENT}/roles/${PRODUCT}`],
    ['PUT', `/api/agents/${AGENT}/platform-admin`],
    ['DELETE', `/api/agents/${AGENT}/platform-admin`],
    ['POST', `/api/api-keys/${KEY}/revocation`],
    ['GET', '/api/api-keys'],
    ['POST', '/api/api-keys'],
    ['POST', '/api/products'],
    ['POST', '/api/companies'],
    ['PUT', `/api/companies/${COMPANY}/name`],
    ['DELETE', `/api/companies/${COMPANY}/domains/acme.test`],
    ['PUT', `/api/tickets/${TICKET}/customer-company`],
    ['GET', `/api/tickets/${TICKET}/customer-open-tickets`],
    ['GET', `/api/tickets/${TICKET}/participants`],
    ['PATCH', `/api/tickets/${TICKET}/participants`],
    ['POST', `/api/products/${PRODUCT}/topics`],
    ['PUT', `/api/topics/${TOPIC}/parent`],
    ['POST', `/api/topics/${TOPIC}/restore`],
    ['DELETE', `/api/teams/${TEAM}/members/${AGENT}`],
    ['PUT', `/api/products/${PRODUCT}/customer-identity`],
    ['GET', '/api/identity-providers'],
    ['POST', '/api/identity-providers'],
    ['PUT', `/api/identity-providers/${PROVIDER}`],
    ['DELETE', `/api/identity-providers/${PROVIDER}`],
    ['PUT', `/api/identity-providers/${PROVIDER}/enabled`],
    ['DELETE', `/api/identity-providers/${PROVIDER}/enabled`],
    ['POST', `/api/identity-providers/${PROVIDER}/client-keys`],
    ['DELETE', `/api/identity-providers/${PROVIDER}/client-keys/${KID}`],
    ['GET', `/api/identity-providers/${PROVIDER}/client-keys/${KID}/certificate`],
  ])('%s %s answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(path, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the support mailboxes (ADR-0048)', () => {
  const MAILBOX = '0f0e6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a99';
  const PRODUCT = '1a0e6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';
  const mailbox = { id: MAILBOX, address: 'soporte@acme.example.com', aliases: [], productId: PRODUCT, isDefault: false, plusAddressing: true, status: 'CONNECTED', connectedAt: '2026-10-12T10:00:00.000Z', disconnectedAt: null, disconnectReason: null };

  it('lists them as the API does', async () => {
    api.stub('GET', '/v1/mailboxes', { status: 200, body: { items: [mailbox] } });
    const response = await send(jar, '/api/mailboxes');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [mailbox] });
  });

  const cases = [
    ['registers the mailbox of a product', 'POST', '/api/mailboxes', { address: 'soporte@acme.example.com', productId: PRODUCT }, '/v1/mailboxes', 201, { id: MAILBOX }],
    ['registers the default mailbox', 'POST', '/api/mailboxes', { address: 'contacto@acme.example.com', productId: null, plusAddressing: false, mode: 'READ_ONLY' }, '/v1/mailboxes', 201, { id: MAILBOX }],
    ['changes its aliases and subaddress option', 'PUT', `/api/mailboxes/${MAILBOX}`, { aliases: ['ayuda@acme.example.com'], plusAddressing: false, mode: 'ACTIVE' }, `/v1/mailboxes/${MAILBOX}`, 204, undefined],
    ['starts its connection', 'POST', `/api/mailboxes/${MAILBOX}/connection`, undefined, `/v1/mailboxes/${MAILBOX}/connection`, 200, { authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=s', expiresAt: '2026-10-12T10:10:00.000Z' }],
    ['finishes it with what Google sent back', 'POST', '/api/mailbox-connections', { state: 's', code: 'c' }, '/v1/mailbox-connections', 200, { mailboxId: MAILBOX }],
    ['disconnects it', 'DELETE', `/api/mailboxes/${MAILBOX}/connection`, undefined, `/v1/mailboxes/${MAILBOX}/connection`, 204, undefined],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, method, path, body, apiPath, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status === 204 ? 204 : 200);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    const call = callTo(method, apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual(body);
  });

  it.each([
    ['a registration without its product', 'POST', '/api/mailboxes', { address: 'soporte@acme.example.com' }],
    ['a field it does not know', 'POST', '/api/mailboxes', { address: 'soporte@acme.example.com', productId: null, refreshToken: 'x' }],
    ['a mailbox that is not an id', 'DELETE', '/api/mailboxes/soporte/connection', undefined],
    ['a return without its code', 'POST', '/api/mailbox-connections', { state: 's' }],
  ] as const)('refuses %s before it reaches the API', async (_label, method, path, body) => {
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the Slack channels (docs/06, ADR-0054)', () => {
  it('lists the channels the bot is in and passes a product\'s or a team\'s choice to the API as it is', async () => {
    const list = { connected: true, channels: [{ id: 'C0SUPPORT', name: 'soporte', isPrivate: false, external: false }] };
    api.stub('GET', '/v1/slack/channels', { status: 200, body: list });
    api.stub('PUT', `/v1/products/${PRODUCT}/slack-channel`, { status: 200, body: { channel: { id: 'C0SUPPORT', name: 'soporte', external: false } } });
    api.stub('PUT', `/v1/teams/${TEAM}/slack-channel`, { status: 200, body: { channel: null } });

    expect(await (await send(jar, '/api/slack/channels')).json()).toEqual(list);
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/slack-channel`, { channelId: 'C0SUPPORT' })).status).toBe(200);
    expect((await mutate(jar, 'PUT', `/api/teams/${TEAM}/slack-channel`, { channelId: null })).status).toBe(200);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/slack-channel`)?.body).toEqual({ channelId: 'C0SUPPORT' });
    expect(callTo('PUT', `/v1/teams/${TEAM}/slack-channel`)?.body).toEqual({ channelId: null });
  });

  it('refuses a choice without its channel, or with a field it does not know, without asking the API', async () => {
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/slack-channel`, {})).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/slack-channel`, { channelId: 'C0SUPPORT', external: false })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  // ADR-0070: the message content in integrations, read and changed through the API, which decides who may change it.
  it('reads the message content setting and passes a change to the API as it is', async () => {
    const off = { contentInIntegrations: false, updatedAt: null };
    const on = { contentInIntegrations: true, updatedAt: '2026-10-20T10:00:00.000Z' };
    api.stub('GET', '/v1/installation/integration-content', { status: 200, body: off });
    api.stub('PUT', '/v1/installation/integration-content', { status: 200, body: on });

    expect(await (await send(jar, '/api/installation/integration-content')).json()).toEqual(off);
    const changed = await mutate(jar, 'PUT', '/api/installation/integration-content', { contentInIntegrations: true });

    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual(on);
    expect(callTo('PUT', '/v1/installation/integration-content')?.body).toEqual({ contentInIntegrations: true });
  });

  it('refuses a change that is not a flag, or with a field it does not know, without asking the API', async () => {
    expect((await mutate(jar, 'PUT', '/api/installation/integration-content', { contentInIntegrations: 'yes' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', '/api/installation/integration-content', { contentInIntegrations: true, productId: PRODUCT })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of a product administrator as the API answers it', async () => {
    api.stub('PUT', '/v1/installation/integration-content', { status: 403, code: 'INSUFFICIENT_ROLE' });

    const refused = await mutate(jar, 'PUT', '/api/installation/integration-content', { contentInIntegrations: true });

    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });

  // ADR-0072 §5, §10: «Retención de datos», read, previewed and saved through the API, which decides who may save it (TENANT_ADMIN) and the range of days.
  it('reads the attachment retention, previews a change and passes the save with its confirmed count to the API as it is', async () => {
    const defaults = { days: 90, startsFrom: 'TICKET_RESOLVED', configured: false, configuredAt: null };
    const saved = { days: 30, startsFrom: 'UPLOADED', configured: true, configuredAt: '2026-10-21T10:00:00.000Z' };
    api.stub('GET', '/v1/installation/attachment-retention', { status: 200, body: defaults });
    api.stub('GET', '/v1/installation/attachment-retention/preview?days=30&startsFrom=UPLOADED', { status: 200, body: { count: 12, bytes: 4096 } });
    api.stub('PUT', '/v1/installation/attachment-retention', { status: 200, body: saved });

    expect(await (await send(jar, '/api/installation/attachment-retention')).json()).toEqual(defaults);
    expect(await (await send(jar, '/api/installation/attachment-retention/preview?days=30&startsFrom=UPLOADED')).json()).toEqual({ count: 12, bytes: 4096 });
    const changed = await mutate(jar, 'PUT', '/api/installation/attachment-retention', { days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 });

    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual(saved);
    expect(callTo('PUT', '/v1/installation/attachment-retention')?.body).toEqual({ days: 30, startsFrom: 'UPLOADED', confirmedCount: 12 });
    expect(callTo('GET', '/v1/installation/attachment-retention/preview?days=30&startsFrom=UPLOADED')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a malformed preview or save of the retention without asking the API', async () => {
    for (const query of ['days=thirty&startsFrom=UPLOADED', 'days=30&startsFrom=FOREVER', 'startsFrom=UPLOADED', 'days=30&startsFrom=UPLOADED&productId=p1']) {
      expect((await send(jar, `/api/installation/attachment-retention/preview?${query}`)).status, query).toBe(422);
    }
    for (const body of [{ days: 30, startsFrom: 'UPLOADED' }, { days: '30', startsFrom: 'UPLOADED', confirmedCount: 0 }, { days: 30, startsFrom: 'NEVER', confirmedCount: 0 }, { days: 30, startsFrom: 'UPLOADED', confirmedCount: 0, keepForever: true }]) {
      expect((await mutate(jar, 'PUT', '/api/installation/attachment-retention', body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of a product administrator, and a term out of range, as the API answers them', async () => {
    api.stub('PUT', '/v1/installation/attachment-retention', { status: 403, code: 'INSUFFICIENT_ROLE' });
    api.stub('GET', '/v1/installation/attachment-retention/preview?days=3&startsFrom=UPLOADED', { status: 422, code: 'INVALID_ATTACHMENT_RETENTION_DATA' });

    const refused = await mutate(jar, 'PUT', '/api/installation/attachment-retention', { days: 30, startsFrom: 'UPLOADED', confirmedCount: 0 });
    const outOfRange = await send(jar, '/api/installation/attachment-retention/preview?days=3&startsFrom=UPLOADED');

    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
    expect(outOfRange.status).toBe(422);
    expect(await outOfRange.json()).toMatchObject({ data: { code: 'INVALID_ATTACHMENT_RETENTION_DATA' } });
  });

  it('passes the two tokens of the Slack app to the API and never keeps or answers them', async () => {
    api.stub('PUT', '/v1/installation/slack', { status: 200, body: { workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' } } });

    const response = await mutate(jar, 'PUT', '/api/installation/slack', { botToken: 'xoxb-CANARY', appToken: 'xapp-CANARY' });

    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain('CANARY');
    expect(callTo('PUT', '/v1/installation/slack')?.body).toEqual({ botToken: 'xoxb-CANARY', appToken: 'xapp-CANARY' });
  });
});

describe('the signing secret of the Slack app (ADR-0077 §5)', () => {
  const SECRET = '0123456789abcdef0123456789abcdef';

  it('passes the signing secret to the API as the agent and answers nothing, never the secret', async () => {
    api.stub('PUT', '/v1/installation/slack/signing-secret', { status: 204 });

    const response = await mutate(jar, 'PUT', '/api/installation/slack/signing-secret', { signingSecret: SECRET });

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    const call = callTo('PUT', '/v1/installation/slack/signing-secret');
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual({ signingSecret: SECRET });
  });

  it('forwards the Problem of the API, which decides the shape and who may save it', async () => {
    api.stub('PUT', '/v1/installation/slack/signing-secret', { status: 422, code: 'INVALID_SLACK_TOKENS' });

    const response = await mutate(jar, 'PUT', '/api/installation/slack/signing-secret', { signingSecret: 'not-hex' });

    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'INVALID_SLACK_TOKENS' } });
  });

  it.each([
    ['no secret', {}],
    ['an empty one', { signingSecret: '' }],
    ['anything beside it', { signingSecret: SECRET, botToken: 'xoxb-1' }],
  ])('refuses %s before calling the API', async (_, body) => {
    const response = await mutate(jar, 'PUT', '/api/installation/slack/signing-secret', body);

    expect(response.status).toBe(422);
    expect(callTo('PUT', '/v1/installation/slack/signing-secret')).toBeUndefined();
  });
});

describe('the invitation of an agent to link their account (ADR-0069)', () => {
  const VALUE = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';
  const EXPIRES = '2026-10-22T12:00:00.000Z';

  it('issues one for the chosen provider and answers the link of the panel, with the value in its fragment, and its expiry', async () => {
    api.stub('POST', `/v1/agents/${AGENT}/invitations`, { status: 201, body: { invitation: VALUE, expiresAt: EXPIRES } });
    const response = await mutate(jar, 'POST', `/api/agents/${AGENT}/invitations`, { provider: 'google' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ link: `${panelOrigin()}/invitation?provider=google#${VALUE}`, expiresAt: EXPIRES });
    const call = callTo('POST', `/v1/agents/${AGENT}/invitations`);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual({ provider: 'google' });
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it.each([
    ['AGENT_INACTIVE', 409],
    ['INVITATION_PROVIDER_NOT_ALLOWED', 422],
  ])('forwards the refusal %s as it is', async (code, status) => {
    api.stub('POST', `/v1/agents/${AGENT}/invitations`, { status, code });
    const response = await mutate(jar, 'POST', `/api/agents/${AGENT}/invitations`, { provider: 'google' });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });

  it.each([
    ['no provider', { provider: '' }],
    ['a provider over 32 characters', { provider: 'x'.repeat(33) }],
    ['a field it does not know', { provider: 'google', subject: 'x' }],
  ])('refuses %s without asking the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', `/api/agents/${AGENT}/invitations`, body);
    expect(response.status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('revokes the live invitation', async () => {
    api.stub('DELETE', `/v1/agents/${AGENT}/invitations`, { status: 204 });
    const response = await mutate(jar, 'DELETE', `/api/agents/${AGENT}/invitations`);
    expect(response.status).toBe(204);
    expect(callTo('DELETE', `/v1/agents/${AGENT}/invitations`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses an agent id that is not one, without asking the API', async () => {
    expect((await mutate(jar, 'DELETE', '/api/agents/not-an-id/invitations')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

// ADR-0072 §8: a file whose retention ran out answers 410 ATTACHMENT_EXPIRED; the panel learns why from the problem, never from a broken download.
describe('the download of an expired file', () => {
  const FILE = 'cf1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a13';

  it('forwards the 410 ATTACHMENT_EXPIRED of the API as a problem, with no file headers', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/attachments/${FILE}`, { status: 410, code: 'ATTACHMENT_EXPIRED' });

    const response = await send(jar, `/api/tickets/${TICKET}/attachments/${FILE}`);

    expect(response.status).toBe(410);
    expect(response.headers.get('content-disposition')).toBeNull();
    expect(await response.json()).toMatchObject({ data: { code: 'ATTACHMENT_EXPIRED' } });
  });
});
