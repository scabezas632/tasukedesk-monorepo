import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The escalation routes of the BFF (ADR-0055) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request, pass it to
 * the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Who may act on an escalation, in which state and towards which team is the
 * API's to decide (golden rule 9).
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
const ESCALATION = '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const SECOND = '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';
const TEAM = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const PRODUCT = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a99';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const summary = (id: string, ticketId: string) => ({ id, ticketIds: [ticketId], tickets: [] as unknown[], state: 'PENDING', teamId: TEAM, level: 2, redirectCount: 0, takerId: null });
const queued = (id: string, ticket: { id: string }) => ({ ...summary(id, ticket.id), tickets: [ticket] });
const escalation = (id: string) => ({ ...summary(id, TICKET), reason: 'Falla la exportación', summary: 'El cliente no puede exportar', legs: [], notes: [], informationRequests: [], closure: null });

describe('the escalations of a ticket', () => {
  it('reads every escalation of the ticket in full, in the order the API lists them, as the agent', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/escalations`, { status: 200, body: { items: [summary(ESCALATION, TICKET), summary(SECOND, TICKET)] } });
    api.stub('GET', `/v1/escalations/${ESCALATION}`, { status: 200, body: escalation(ESCALATION) });
    api.stub('GET', `/v1/escalations/${SECOND}`, { status: 200, body: escalation(SECOND) });
    const response = await send(jar, `/api/tickets/${TICKET}/escalations`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [escalation(ESCALATION), escalation(SECOND)] });
    expect(callTo('GET', `/v1/escalations/${SECOND}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('escalates the ticket with the team, the reason and the summary the help desk wrote', async () => {
    const body = { teamId: TEAM, reason: 'Falla la exportación', summary: 'El cliente no puede exportar' };
    api.stub('POST', `/v1/tickets/${TICKET}/escalations`, { status: 201, body: { escalationId: ESCALATION } });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/escalations`, body);
    expect(response.status).toBe(200); // the BFF answers what it created as every route of the panel does
    expect(await response.json()).toEqual({ escalationId: ESCALATION });
    expect(callTo('POST', `/v1/tickets/${TICKET}/escalations`)?.body).toEqual(body);
  });

  it('refuses an escalation without a summary or to a team that is not an id, without asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/escalations`, { teamId: TEAM, reason: 'x', summary: '   ' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/escalations`, { teamId: 'Tecnología', reason: 'x', summary: 'y' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards TICKET_NOT_ESCALATABLE with its code, so the panel says why', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/escalations`, { status: 409, code: 'TICKET_NOT_ESCALATABLE' });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/escalations`, { teamId: TEAM, reason: 'x', summary: 'y' });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_NOT_ESCALATABLE' } });
  });
});

describe('the history of a ticket (ADR-0067)', () => {
  const linkedFact = { id: '4e1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a08', type: 'TICKET_LINKED', occurredAt: '2026-10-18T16:40:00.000Z', actor: { type: 'AGENT', id: TEAM }, escalationId: ESCALATION, teamId: TEAM };

  it('reads a page of the history as the agent and answers it as it is', async () => {
    const page = { items: [linkedFact], nextCursor: 'c2' };
    api.stub('GET', `/v1/tickets/${TICKET}/activity`, { status: 200, body: page });
    const response = await send(jar, `/api/tickets/${TICKET}/activity`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(page);
    expect(callTo('GET', `/v1/tickets/${TICKET}/activity`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the limit and the cursor of the next page on to the API', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/activity?limit=30&cursor=c2`, { status: 200, body: { items: [], nextCursor: null } });
    const response = await send(jar, `/api/tickets/${TICKET}/activity?limit=30&cursor=c2`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [], nextCursor: null });
  });

  it.each([
    ['a ticket that is not an id', `/api/tickets/not-an-id/activity`],
    ['a limit of zero', `/api/tickets/${TICKET}/activity?limit=0`],
    ['a limit over a hundred', `/api/tickets/${TICKET}/activity?limit=101`],
    ['an empty cursor', `/api/tickets/${TICKET}/activity?cursor=`],
    ['a parameter nobody declared', `/api/tickets/${TICKET}/activity?type=TICKET_LINKED`],
  ])('refuses %s without asking the API', async (_, path) => {
    expect((await send(jar, path)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards TICKET_NOT_FOUND with its code, as the API says it to whoever may not read the ticket', async () => {
    api.stub('GET', `/v1/tickets/${OTHER_TICKET}/activity`, { status: 404, code: 'TICKET_NOT_FOUND' });
    const response = await send(jar, `/api/tickets/${OTHER_TICKET}/activity`);
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_NOT_FOUND' } });
  });
});

describe('the queue of a team', () => {
  it('reads a page of the queue and names the ticket of each escalation from the page itself, without reading any ticket', async () => {
    const titled = { id: TICKET, number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' };
    const untitled = { id: OTHER_TICKET, number: 'IBU-8', subject: null, excerpt: 'La factura viene mal', priority: 'LOW' };
    api.stub('GET', `/v1/escalations?teamId=${TEAM}&state=PENDING&limit=25`, { status: 200, body: { items: [queued(ESCALATION, titled), queued(SECOND, untitled)], nextCursor: 'c2' } });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}&state=PENDING&limit=25`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      items: [queued(ESCALATION, titled), queued(SECOND, untitled)],
      nextCursor: 'c2',
      tickets: {
        [TICKET]: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: null, tagIds: [] },
        [OTHER_TICKET]: { number: 'IBU-8', subject: null, excerpt: 'La factura viene mal', priority: 'LOW', topicId: null, tagIds: [] },
      },
    });
    expect(api.calls.filter((call) => call.path.startsWith('/v1/tickets/'))).toHaveLength(0);
  });

  it('still lists an escalation whose ticket the API does not name, without its name', async () => {
    api.stub('GET', `/v1/escalations?teamId=${TEAM}`, { status: 200, body: { items: [summary(ESCALATION, OTHER_TICKET)], nextCursor: null } });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [summary(ESCALATION, OTHER_TICKET)], nextCursor: null, tickets: { [OTHER_TICKET]: null } });
  });

  // ADR-0129 §6: without a team the queue is the product's, in every state unless one is asked.
  it('reads the queues of every team of a product, in every state, and names the tickets of the page', async () => {
    const titled = { id: TICKET, number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH' };
    api.stub('GET', `/v1/escalations?productId=${PRODUCT}&state=closed&sort=subject&direction=desc`, { status: 200, body: { items: [queued(ESCALATION, titled)], nextCursor: null } });
    const response = await send(jar, `/api/escalations?productId=${PRODUCT}&state=closed&sort=subject&direction=desc`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [queued(ESCALATION, titled)], nextCursor: null, tickets: { [TICKET]: { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: null, tagIds: [] } } });
  });

  it('refuses a queue with no team and no product, with a state the API does not have, or with a field it does not know, without asking the API', async () => {
    expect((await send(jar, '/api/escalations')).status).toBe(422);
    expect((await send(jar, `/api/escalations?state=PENDING`)).status).toBe(422);
    expect((await send(jar, `/api/escalations?teamId=${TEAM}&state=OPEN`)).status).toBe(422);
    expect((await send(jar, `/api/escalations?teamId=${TEAM}&state=all`)).status).toBe(422);
    expect((await send(jar, `/api/escalations?teamId=${TEAM}&scope=all`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards ESCALATION_QUEUE_NOT_ALLOWED for a team the agent may not read', async () => {
    api.stub('GET', `/v1/escalations?teamId=${TEAM}`, { status: 403, code: 'ESCALATION_QUEUE_NOT_ALLOWED' });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}`);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'ESCALATION_QUEUE_NOT_ALLOWED' } });
  });
});

describe('one escalation', () => {
  it('reads it as the agent and returns it as it is', async () => {
    api.stub('GET', `/v1/escalations/${ESCALATION}`, { status: 200, body: escalation(ESCALATION) });
    const response = await send(jar, `/api/escalations/${ESCALATION}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(escalation(ESCALATION));
  });

  const cases = [
    ['takes it', 'take', undefined, { escalationId: ESCALATION, state: 'IN_PROGRESS' }],
    ['releases it back to the team queue (ADR-0071 §9)', 'release', undefined, { escalationId: ESCALATION, state: 'PENDING' }],
    ['asks the help desk for information', 'request-information', { question: '¿Qué versión usa?' }, { escalationId: ESCALATION, requestId: SECOND, state: 'AWAITING_INFORMATION' }],
    ['answers the question of the specialists', 'provide-information', { answer: 'La 4.2' }, { escalationId: ESCALATION, state: 'IN_PROGRESS' }],
    ['resolves it with a note', 'resolve', { resolution: 'Corregido en la 4.3' }, { escalationId: ESCALATION, state: 'RESOLVED' }],
    ['returns it to the help desk with a reason', 'return', { reason: 'No es de este equipo' }, { escalationId: ESCALATION, state: 'RETURNED' }],
    ['redirects it to another team with a reason', 'redirect', { teamId: TEAM, reason: 'Es de facturación' }, { escalationId: ESCALATION, state: 'PENDING' }],
    ['adds a note', 'notes', { body: 'Revisando los registros' }, { escalationId: ESCALATION, noteId: SECOND }],
  ] as const;

  it.each(cases)('%s: the API gets the same request as the agent, and the answer comes back as it is', async (_label, action, body, answer) => {
    const apiPath = `/v1/escalations/${ESCALATION}/${action}`;
    api.stub('POST', apiPath, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/${action}`, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    const call = callTo('POST', apiPath);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    if (body !== undefined) expect(call?.body).toEqual(body);
  });

  it.each(cases.filter(([, , body]) => body !== undefined))('%s: refuses an empty text or a field it does not know, without asking the API', async (_label, action, body) => {
    const empty = Object.fromEntries(Object.entries(body ?? {}).map(([key, value]) => [key, key === 'teamId' ? value : '  ']));
    expect((await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/${action}`, empty)).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/${action}`, { ...body, extra: true })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  // ADR-0071 §8: the one action that is a PUT, with the agent it names.
  it('assigns it: the API gets the agent as the agent sent it, and the answer comes back as it is', async () => {
    const answer = { escalationId: ESCALATION, state: 'IN_PROGRESS' };
    api.stub('PUT', `/v1/escalations/${ESCALATION}/assignee`, { status: 200, body: answer });
    const response = await mutate(jar, 'PUT', `/api/escalations/${ESCALATION}/assignee`, { agentId: TEAM });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('PUT', `/v1/escalations/${ESCALATION}/assignee`)?.body).toEqual({ agentId: TEAM });
  });

  it('refuses an assignee that is not an id or a field it does not know, without asking the API', async () => {
    expect((await mutate(jar, 'PUT', `/api/escalations/${ESCALATION}/assignee`, { agentId: 'Tomás' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/escalations/${ESCALATION}/assignee`, { agentId: TEAM, extra: true })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('refuses an escalation that is not an id, and a change without the CSRF header', async () => {
    expect((await send(jar, '/api/escalations/IBU-7')).status).toBe(422);
    const noCsrf = await send(jar, `/api/escalations/${ESCALATION}/take`, { method: 'POST' });
    expect(noCsrf.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [403, 'ESCALATION_ACTION_NOT_ALLOWED'],
    [409, 'INVALID_ESCALATION_TRANSITION'],
    [409, 'REDIRECT_LIMIT_REACHED'],
  ])('forwards %s %s with its code', async (status, code) => {
    api.stub('POST', `/v1/escalations/${ESCALATION}/take`, { status, code });
    const response = await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/take`);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('the tickets of an escalation (ADR-0066)', () => {
  it('links a ticket: the API gets the ticket as the agent, and the answer comes back as it is', async () => {
    const answer = { escalationId: ESCALATION, ticketId: OTHER_TICKET, linked: true };
    api.stub('POST', `/v1/escalations/${ESCALATION}/tickets`, { status: 200, body: answer });
    const response = await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/tickets`, { ticketId: OTHER_TICKET });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    const call = callTo('POST', `/v1/escalations/${ESCALATION}/tickets`);
    expect(call?.headers.authorization).toMatch(/^Bearer /);
    expect(call?.body).toEqual({ ticketId: OTHER_TICKET });
  });

  it('unlinks a ticket: the API gets the escalation and the ticket as the agent, and the answer comes back as it is', async () => {
    const answer = { escalationId: ESCALATION, ticketId: OTHER_TICKET, unlinked: true };
    api.stub('DELETE', `/v1/escalations/${ESCALATION}/tickets/${OTHER_TICKET}`, { status: 200, body: answer });
    const response = await mutate(jar, 'DELETE', `/api/escalations/${ESCALATION}/tickets/${OTHER_TICKET}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(answer);
    expect(callTo('DELETE', `/v1/escalations/${ESCALATION}/tickets/${OTHER_TICKET}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('refuses a ticket that is not an id, a field it does not know, or a change without the CSRF header, without asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/tickets`, { ticketId: 'IBU-8' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/tickets`, { ticketId: OTHER_TICKET, extra: true })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/escalations/IBU-7/tickets`, { ticketId: OTHER_TICKET })).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api/escalations/${ESCALATION}/tickets/IBU-8`)).status).toBe(422);
    expect((await send(jar, `/api/escalations/${ESCALATION}/tickets/${OTHER_TICKET}`, { method: 'DELETE' })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [409, 'TICKET_NOT_LINKABLE', 'OTHER_PRODUCT'],
    [409, 'TICKET_NOT_LINKABLE', 'SOLVED'],
    [409, 'ESCALATION_LIMIT_REACHED', undefined],
    [409, 'INVALID_ESCALATION_TRANSITION', undefined],
    [409, 'CONCURRENT_MODIFICATION', undefined],
    [404, 'TICKET_NOT_FOUND', undefined],
    [403, 'ESCALATION_ACTION_NOT_ALLOWED', undefined],
  ])('forwards %s %s (%s) of a link with its code and reason', async (status, code, reason) => {
    api.stub('POST', `/v1/escalations/${ESCALATION}/tickets`, { status, code, ...(reason === undefined ? {} : { field: 'ticketId', reason }) });
    const response = await mutate(jar, 'POST', `/api/escalations/${ESCALATION}/tickets`, { ticketId: OTHER_TICKET });
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, ...(reason === undefined ? {} : { field: 'ticketId', reason }) } });
  });

  it('forwards TICKET_NOT_UNLINKABLE of the origin ticket with its reason', async () => {
    api.stub('DELETE', `/v1/escalations/${ESCALATION}/tickets/${TICKET}`, { status: 409, code: 'TICKET_NOT_UNLINKABLE', field: 'ticketId', reason: 'ORIGIN' });
    const response = await mutate(jar, 'DELETE', `/api/escalations/${ESCALATION}/tickets/${TICKET}`);
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'TICKET_NOT_UNLINKABLE', reason: 'ORIGIN' } });
  });
});

// ADR-0129 §6: the counts of the columns, with the filters of each list and no paging.
describe('the counts of the escalation columns', () => {
  const counts = { counts: [{ state: 'PENDING', count: 1000, capped: true }, { state: 'RESOLVED', count: 0, capped: false }] };

  it('passes the filters and the states of a queue to GET /v1/escalations/state-counts as the agent, and returns the counts as they are', async () => {
    const query = `productId=${PRODUCT}&state=open&states=PENDING%2CIN_PROGRESS`;
    api.stub('GET', `/v1/escalations/state-counts?${query}`, { status: 200, body: counts });
    const response = await send(jar, `/api/escalations/state-counts?${query}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(counts);
    expect(callTo('GET', `/v1/escalations/state-counts?${query}`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the view and the state of «Mis derivaciones» to GET /v1/me/escalations/state-counts', async () => {
    api.stub('GET', '/v1/me/escalations/state-counts?scope=assigned&state=closed&states=RESOLVED', { status: 200, body: counts });
    const response = await send(jar, '/api/me/escalations/state-counts?scope=assigned&state=closed&states=RESOLVED');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(counts);
    api.stub('GET', '/v1/me/escalations/state-counts', { status: 200, body: counts });
    expect((await send(jar, '/api/me/escalations/state-counts')).status).toBe(200);
  });

  it('refuses a count with no team and no product, with paging or with states that are not states, before it reaches the API', async () => {
    for (const path of [
      '/api/escalations/state-counts',
      `/api/escalations/state-counts?teamId=${TEAM}&limit=5`,
      `/api/escalations/state-counts?teamId=${TEAM}&cursor=c2`,
      `/api/escalations/state-counts?teamId=${TEAM}&states=open`,
      '/api/me/escalations/state-counts?limit=5',
      '/api/me/escalations/state-counts?states=PENDING,',
      '/api/me/escalations/state-counts?scope=team',
    ]) {
      const response = await send(jar, path);
      expect(response.status, path).toBe(422);
      expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    }
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of the API for a queue the agent may not read', async () => {
    api.stub('GET', `/v1/escalations/state-counts?teamId=${TEAM}`, { status: 403, code: 'ESCALATION_QUEUE_NOT_ALLOWED' });
    const response = await send(jar, `/api/escalations/state-counts?teamId=${TEAM}`);
    expect(response.status).toBe(403);
  });
});
