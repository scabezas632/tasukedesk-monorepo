import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0173 §2, §9: the routes of the bulletins of Shirase. They pass the request through the SDK as the agent; who may do what is the API's to say. */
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

const BULLETIN = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const UPDATE = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a08';
const COMPONENT = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const COMPANY = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a0a';
const draft = { kind: 'INCIDENT', title: 'No se puede ingresar', text: '', stage: 'INVESTIGATING', startedAt: null, components: [{ componentId: COMPONENT, impact: 'DOWN' }], audience: { kind: 'SOME', companyIds: [COMPANY] } };
const schedule = { startsAt: '2027-01-03T01:00:00.000Z', endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: null };
const maintenance = { kind: 'MAINTENANCE', title: 'Mantención de documentos', components: [{ componentId: COMPONENT }], audience: { kind: 'ALL' }, schedule };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the bulletins of Shirase', () => {
  it.each([
    ['/api/bulletins', '/v1/bulletins', { open: [], drafts: [], closedCount: 0 }],
    [`/api/bulletins/${BULLETIN}`, `/v1/bulletins/${BULLETIN}`, { id: BULLETIN }],
    ['/api/bulletins/closed?limit=30&cursor=abc', '/v1/bulletins/closed?limit=30&cursor=abc', { items: [], nextCursor: null }],
    ['/api/bulletins/discarded?limit=30&cursor=abc', '/v1/bulletins/discarded?limit=30&cursor=abc', { items: [], nextCursor: null }],
  ])('reads %s as the API says it', async (route, path, body) => {
    api.stub('GET', path, { status: 200, body });
    expect(await (await send(jar, route)).json()).toEqual(body);
  });

  // A Publicador alone does not read the registry of companies: these are the names only, every page of them as one list.
  it('reads the companies a bulletin may be for, every page', async () => {
    api.stub('GET', '/v1/bulletins/companies?limit=100', { status: 200, body: { items: [{ id: COMPANY, name: 'Norte' }], nextCursor: 'more' } });
    api.stub('GET', '/v1/bulletins/companies?limit=100&cursor=more', { status: 200, body: { items: [{ id: BULLETIN, name: 'Sur' }], nextCursor: null } });
    expect(await (await send(jar, '/api/bulletins/companies')).json()).toEqual({ items: [{ id: COMPANY, name: 'Norte' }, { id: BULLETIN, name: 'Sur' }] });
  });

  it.each([
    [`/api/bulletins/${BULLETIN}/affected-contacts`, `/v1/bulletins/${BULLETIN}/affected-contacts`],
    [`/api/bulletins/${BULLETIN}/affected-contacts?limit=20&cursor=abc`, `/v1/bulletins/${BULLETIN}/affected-contacts?limit=20&cursor=abc`],
  ])('reads who an incident affects, %s', async (route, path) => {
    const body = { total: 0, others: 2, items: [], nextCursor: null };
    api.stub('GET', path, { status: 200, body });
    expect(await (await send(jar, route)).json()).toEqual(body);
  });

  it('passes on a refusal', async () => {
    api.stub('GET', '/v1/bulletins', { status: 403, code: 'BULLETIN_NOT_ALLOWED' });
    const refused = await send(jar, '/api/bulletins');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'BULLETIN_NOT_ALLOWED' } });
  });

  it.each([
    ['POST', '/api/bulletins', '/v1/bulletins', draft, 201, { id: BULLETIN, version: 1 }],
    ['PUT', `/api/bulletins/${BULLETIN}/draft`, `/v1/bulletins/${BULLETIN}/draft`, { expectedVersion: 1, ...draft }, 200, { version: 2 }],
    // What an alert brought: no impact yet, and no title when nobody knows what it affects.
    ['PUT', `/api/bulletins/${BULLETIN}/draft`, `/v1/bulletins/${BULLETIN}/draft`, { expectedVersion: 1, ...draft, title: '', components: [{ componentId: COMPONENT, impact: null }] }, 200, { version: 2 }],
    ['POST', `/api/bulletins/${BULLETIN}/discard`, `/v1/bulletins/${BULLETIN}/discard`, { expectedVersion: 1 }, 204, undefined],
    ['POST', `/api/bulletins/${BULLETIN}/joined-drafts`, `/v1/bulletins/${BULLETIN}/joined-drafts`, { drafts: [{ id: UPDATE, expectedVersion: 2 }] }, 204, undefined],
    ['POST', `/api/bulletins/${BULLETIN}/publish`, `/v1/bulletins/${BULLETIN}/publish`, { expectedVersion: 1 }, 200, { version: 2 }],
    ['PUT', `/api/bulletins/${BULLETIN}`, `/v1/bulletins/${BULLETIN}`, { expectedVersion: 2, kind: 'INCIDENT', title: 'Otro', components: draft.components, audience: { kind: 'ALL' } }, 200, { version: 3 }],
    ['POST', '/api/bulletins', '/v1/bulletins', { ...maintenance, schedule: { startsAt: null, endsAt: null, visibleFrom: null }, text: '' }, 201, { id: BULLETIN, version: 1 }],
    ['PUT', `/api/bulletins/${BULLETIN}`, `/v1/bulletins/${BULLETIN}`, { expectedVersion: 2, ...maintenance }, 200, { version: 3 }],
    ['POST', `/api/bulletins/${BULLETIN}/updates`, `/v1/bulletins/${BULLETIN}/updates`, { expectedVersion: 2, stage: 'IN_PROGRESS', text: 'Empezamos' }, 200, { version: 3 }],
    ['POST', `/api/bulletins/${BULLETIN}/updates`, `/v1/bulletins/${BULLETIN}/updates`, { expectedVersion: 2, stage: 'RESOLVED', text: 'Listo' }, 200, { version: 3 }],
    ['PUT', `/api/bulletins/${BULLETIN}/updates/${UPDATE}`, `/v1/bulletins/${BULLETIN}/updates/${UPDATE}`, { expectedVersion: 2, text: 'Corregido' }, 200, { version: 3 }],
  ] as const)('%s %s asks the API the same', async (method, route, path, body, status, answer) => {
    api.stub(method, path, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, route, body);
    expect(response.status).toBe(status);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    expect(callTo(method, path)?.body).toEqual(body);
  });

  it('ignores a component that an alert suggested, which has no body to send', async () => {
    const path = `/v1/bulletins/${BULLETIN}/ignored-components/${COMPONENT}`;
    api.stub('PUT', path, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/bulletins/${BULLETIN}/ignored-components/${COMPONENT}`)).status).toBe(204);
    expect(callTo('PUT', path)).toBeDefined();
    api.clearCalls();
    for (const wrong of [`nope/ignored-components/${COMPONENT}`, `${BULLETIN}/ignored-components/nope`]) expect((await mutate(jar, 'PUT', `/api/bulletins/${wrong}`)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });

  it('refuses a body that is not the shape of one, and an id that is not one, before asking the API', async () => {
    expect((await mutate(jar, 'POST', '/api/bulletins', { ...draft, stage: 'RESOLVED' })).status).toBe(422);
    for (const audience of [undefined, { kind: 'SOME' }, { kind: 'ALL', companyIds: [COMPANY] }, { kind: 'SOME', companyIds: ['nope'] }]) expect((await mutate(jar, 'POST', '/api/bulletins', { ...draft, audience })).status).toBe(422);
    for (const wrong of [{ components: draft.components }, { schedule: null }, { stage: 'SCHEDULED' }]) expect((await mutate(jar, 'POST', '/api/bulletins', { ...maintenance, text: '', ...wrong })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/bulletins/${BULLETIN}`, { expectedVersion: 2, ...maintenance, schedule: { ...schedule, endsAt: null } })).status).toBe(422);
    // A new one needs a title, and a published one says an impact.
    for (const wrong of [draft, { ...maintenance, text: '' }]) expect((await mutate(jar, 'POST', '/api/bulletins', { ...wrong, title: '' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/bulletins/${BULLETIN}/draft`, { expectedVersion: 1, ...maintenance, text: '', title: '' })).status).toBe(422);
    const withoutImpact = { expectedVersion: 2, kind: 'INCIDENT', title: 'Otro', audience: { kind: 'ALL' }, components: [{ componentId: COMPONENT, impact: null }] };
    expect((await mutate(jar, 'PUT', `/api/bulletins/${BULLETIN}`, withoutImpact)).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/bulletins/${BULLETIN}/publish`, {})).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/bulletins/${BULLETIN}/updates`, { expectedVersion: 1, stage: 'IDENTIFIED', text: '' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/bulletins/nope/discard', { expectedVersion: 1 })).status).toBe(422);
    const other = { id: UPDATE, expectedVersion: 2 };
    for (const drafts of [undefined, [], [{ id: UPDATE }], [{ ...other, title: 'x' }], Array.from({ length: 51 }, () => other)]) expect((await mutate(jar, 'POST', `/api/bulletins/${BULLETIN}/joined-drafts`, { drafts })).status).toBe(422);
    for (const list of ['closed', 'discarded']) expect((await send(jar, `/api/bulletins/${list}?limit=500`)).status).toBe(422);
    for (const wrong of ['nope/affected-contacts', `${BULLETIN}/affected-contacts?limit=500`, `${BULLETIN}/affected-contacts?name=Ana`]) expect((await send(jar, `/api/bulletins/${wrong}`)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

// ADR-0173 §5: the link between a ticket and a bulletin, from the ticket, for many at once and as a filter of the list and the search.
describe('the tickets linked to a bulletin', () => {
  const TICKET = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a0b';

  it.each([BULLETIN, null])('links a ticket to %s as the API says it', async (bulletinId) => {
    api.stub('PUT', `/v1/tickets/${TICKET}/bulletin`, { status: 204 });
    expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/bulletin`, { bulletinId })).status).toBe(204);
    expect(callTo('PUT', `/v1/tickets/${TICKET}/bulletin`)?.body).toEqual({ bulletinId });
  });

  it('forwards the refusal, and refuses a malformed request without asking the API', async () => {
    api.stub('PUT', `/v1/tickets/${TICKET}/bulletin`, { status: 422, code: 'BULLETIN_NOT_AVAILABLE' });
    const refused = await mutate(jar, 'PUT', `/api/tickets/${TICKET}/bulletin`, { bulletinId: BULLETIN });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'BULLETIN_NOT_AVAILABLE' } });
    api.clearCalls();
    for (const body of [{}, { bulletinId: 'x' }, { bulletinId: BULLETIN, extra: true }]) expect((await mutate(jar, 'PUT', `/api/tickets/${TICKET}/bulletin`, body)).status).toBe(422);
    expect((await mutate(jar, 'PUT', '/api/tickets/IBU-7/bulletin', { bulletinId: null })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('links many at once', async () => {
    api.stub('POST', '/v1/ticket-bulk-actions', { status: 200, body: { results: [] } });
    const body = { ticketIds: [TICKET], action: { type: 'LINK_BULLETIN', bulletinId: BULLETIN } };
    expect((await mutate(jar, 'POST', '/api/ticket-bulk-actions', body)).status).toBe(200);
    expect(callTo('POST', '/v1/ticket-bulk-actions')?.body).toEqual(body);
    for (const action of [{ type: 'LINK_BULLETIN' }, { type: 'LINK_BULLETIN', bulletinId: null }]) expect((await mutate(jar, 'POST', '/api/ticket-bulk-actions', { ticketIds: [TICKET], action })).status).toBe(422);
  });

  it.each([BULLETIN, 'none'])('lists and searches the tickets of bulletin %s', async (bulletinId) => {
    api.stub('GET', `/v1/tickets?bulletinId=${bulletinId}`, { status: 200, body: { items: [], nextCursor: null } });
    expect((await send(jar, `/api/tickets?bulletinId=${bulletinId}`)).status).toBe(200);
    api.stub('POST', '/v1/tickets/search', { status: 200, body: { items: [], degraded: false, truncated: false } });
    expect((await mutate(jar, 'POST', '/api/tickets/search', { q: 'ingreso', bulletinId })).status).toBe(200);
    expect(callTo('POST', '/v1/tickets/search')?.body).toEqual({ q: 'ingreso', bulletinId });
  });

  it('refuses a bulletin that is neither an id nor none', async () => {
    expect((await send(jar, '/api/tickets?bulletinId=all')).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/tickets/search', { q: 'ingreso', bulletinId: 'all' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});
