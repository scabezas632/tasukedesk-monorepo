import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { panelTestEnv } from './support/panel-env';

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
  setupTimeout: 240_000,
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

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const summary = (id: string, ticketId: string) => ({ id, ticketIds: [ticketId], state: 'PENDING', teamId: TEAM, level: 2, redirectCount: 0, takerId: null });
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

describe('the queue of a team', () => {
  it('reads a page of the queue and names the ticket of each escalation, asking for each ticket once', async () => {
    api.stub('GET', `/v1/escalations?teamId=${TEAM}&state=PENDING&limit=25`, { status: 200, body: { items: [summary(ESCALATION, TICKET), summary(SECOND, TICKET)], nextCursor: 'c2' } });
    api.stub('GET', `/v1/tickets/${TICKET}`, { status: 200, body: { viewer: 'AGENT', id: TICKET, number: 'IBU-7', subject: 'Exportar obras', priority: 'HIGH', messages: [{ body: 'secret' }], contact: { displayName: 'Jane' } } });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}&state=PENDING&limit=25`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [summary(ESCALATION, TICKET), summary(SECOND, TICKET)], nextCursor: 'c2', tickets: { [TICKET]: { number: 'IBU-7', subject: 'Exportar obras', priority: 'HIGH' } } });
    expect(api.count(`/v1/tickets/${TICKET}`)).toBe(1);
  });

  it('still lists an escalation whose ticket cannot be read, without its name', async () => {
    api.stub('GET', `/v1/escalations?teamId=${TEAM}`, { status: 200, body: { items: [summary(ESCALATION, OTHER_TICKET)], nextCursor: null } });
    api.stub('GET', `/v1/tickets/${OTHER_TICKET}`, { status: 404, code: 'TICKET_NOT_FOUND' });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [summary(ESCALATION, OTHER_TICKET)], nextCursor: null, tickets: { [OTHER_TICKET]: null } });
  });

  it('fails the page when a ticket cannot be read for any reason but not found, instead of showing it as out of reach', async () => {
    api.stub('GET', `/v1/escalations?teamId=${TEAM}`, { status: 200, body: { items: [summary(ESCALATION, TICKET), summary(SECOND, OTHER_TICKET)], nextCursor: null } });
    api.stub('GET', `/v1/tickets/${TICKET}`, { status: 200, body: { viewer: 'AGENT', id: TICKET, number: 'IBU-7', subject: null, priority: 'LOW' } });
    api.stub('GET', `/v1/tickets/${OTHER_TICKET}`, { status: 503, code: 'API_UNAVAILABLE' });
    const response = await send(jar, `/api/escalations?teamId=${TEAM}`);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ data: { code: 'API_UNAVAILABLE' } });
  });

  it('refuses a queue without a team, with a state the API does not have, or with a field it does not know, without asking the API', async () => {
    expect((await send(jar, '/api/escalations')).status).toBe(422);
    expect((await send(jar, `/api/escalations?teamId=${TEAM}&state=OPEN`)).status).toBe(422);
    expect((await send(jar, `/api/escalations?teamId=${TEAM}&productId=${TEAM}`)).status).toBe(422);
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
