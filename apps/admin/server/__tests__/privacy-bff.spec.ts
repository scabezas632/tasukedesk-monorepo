import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/** ADR-0191: the routes of the personal data requests. They pass the request through the SDK as the agent; who may see one, and what may be done with it, is the API's to say. */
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

const REQUEST = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5b01';
const TICKET = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5b02';
const MESSAGE = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5b03';
const CONTACT = '3d2f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5b04';
const route = `/api/privacy/requests/${REQUEST}`;
const upstream = `/v1/privacy/requests/${REQUEST}`;
const opened = { kind: 'ERASURE', name: 'Ana Rojas', email: 'ana@cliente.test', askedOn: '2027-01-04', identityCheck: 'REGISTERED_EMAIL', ticketNumber: 'IBU-12' };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the personal data requests', () => {
  it.each([
    ['/api/privacy/requests', '/v1/privacy/requests', { items: [], nextCursor: null }],
    ['/api/privacy/requests?state=CLOSED&limit=30&cursor=abc', '/v1/privacy/requests?state=CLOSED&limit=30&cursor=abc', { items: [], nextCursor: null }],
    [route, upstream, { id: REQUEST, number: 'PRI-12' }],
    [`${route}/erasure`, `${upstream}/erasure`, { blocked: false }],
    [`${route}/disclosure`, `${upstream}/disclosure`, { withheld: 3 }],
    [`${route}/internal-texts/${TICKET}`, `${upstream}/internal-texts/${TICKET}`, { items: [] }],
    [`${route}/freeze`, `${upstream}/freeze`, { contacts: [] }],
    [`${route}/correction`, `${upstream}/correction`, { contacts: [] }],
    ['/api/privacy/frozen-contacts?limit=30&cursor=abc', '/v1/privacy/frozen-contacts?limit=30&cursor=abc', { items: [], nextCursor: null }],
  ])('reads %s as the API says it, and lets nobody keep it', async (path, apiPath, body) => {
    api.stub('GET', apiPath, { status: 200, body });
    const response = await send(jar, path);
    expect(await response.json()).toEqual(body);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('passes on a refusal', async () => {
    api.stub('GET', '/v1/privacy/requests', { status: 403, code: 'PERSONAL_DATA_NOT_ALLOWED' });
    const refused = await send(jar, '/api/privacy/requests');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'PERSONAL_DATA_NOT_ALLOWED' } });
  });

  it.each([
    ['opens one', 'POST', '/api/privacy/requests', '/v1/privacy/requests', opened, 201, { id: REQUEST, number: 'PRI-12' }],
    ['looks for the person, in the body and never in the address', 'POST', `${route}/person-search`, `${upstream}/person-search`, { text: 'ana@cliente.test' }, 200, { contacts: [], more: false, copy: null }],
    ['looks for who asked', 'POST', `${route}/person-search`, `${upstream}/person-search`, {}, 200, { contacts: [], more: false, copy: null }],
    ['says who the person is', 'PUT', `${route}/person`, `${upstream}/person`, { contactIds: [CONTACT], copyAddresses: ['ana@otro.test'] }, 204, undefined],
    ['writes how the identity was checked', 'PUT', `${route}/identity-check`, `${upstream}/identity-check`, { identityCheck: 'PRODUCT_SIGN_IN' }, 204, undefined],
    ['extends the deadline', 'POST', `${route}/extension`, `${upstream}/extension`, { reason: 'COMPLEX' }, 204, undefined],
    ['rejects it', 'POST', `${route}/rejection`, `${upstream}/rejection`, { reason: 'NOT_OURS' }, 204, undefined],
    ['answers it', 'POST', `${route}/answer`, `${upstream}/answer`, undefined, 204, undefined],
    ['leaves a ticket out', 'PUT', `${route}/kept-tickets/${TICKET}`, `${upstream}/kept-tickets/${TICKET}`, { reason: 'LEGAL_DUTY' }, 204, undefined],
    ['takes a ticket in again', 'DELETE', `${route}/kept-tickets/${TICKET}`, `${upstream}/kept-tickets/${TICKET}`, undefined, 204, undefined],
    ['chooses a text of somebody else', 'PUT', `${route}/chosen-texts/${MESSAGE}`, `${upstream}/chosen-texts/${MESSAGE}`, undefined, 204, undefined],
    ['leaves that text', 'DELETE', `${route}/chosen-texts/${MESSAGE}`, `${upstream}/chosen-texts/${MESSAGE}`, undefined, 204, undefined],
    ['confirms the erasure', 'POST', `${route}/erasure/confirmation`, `${upstream}/erasure/confirmation`, { number: 'PRI-12' }, 204, undefined],
    ['cancels it', 'DELETE', `${route}/erasure/confirmation`, `${upstream}/erasure/confirmation`, undefined, 204, undefined],
    ['tries it again', 'POST', `${route}/erasure/retry`, `${upstream}/erasure/retry`, undefined, 204, undefined],
    ['writes what the person is told of the internal texts', 'PUT', `${route}/extract`, `${upstream}/extract`, { text: '' }, 204, undefined],
    ['asks for the file', 'POST', `${route}/file`, `${upstream}/file`, { language: 'en' }, 204, undefined],
    ['writes that the person accepts that a ticket goes on', 'PUT', `${route}/accepted-tickets/${TICKET}`, `${upstream}/accepted-tickets/${TICKET}`, undefined, 204, undefined],
    ['takes it back', 'DELETE', `${route}/accepted-tickets/${TICKET}`, `${upstream}/accepted-tickets/${TICKET}`, undefined, 204, undefined],
    ['freezes the data', 'POST', `${route}/freeze`, `${upstream}/freeze`, undefined, 204, undefined],
    ['unfreezes them', 'POST', `/api/privacy/frozen-contacts/${CONTACT}/unfreeze`, `/v1/privacy/frozen-contacts/${CONTACT}/unfreeze`, { personTold: true }, 204, undefined],
    ['corrects the data', 'POST', `${route}/correction`, `${upstream}/correction`, { contactId: CONTACT, name: 'Ana Rojas', email: 'ana@cliente.test' }, 204, undefined],
    ['says that a copy outside is erased', 'PUT', `${route}/external-copies/SLACK`, `${upstream}/external-copies/SLACK`, undefined, 204, undefined],
    ['says that it is not', 'DELETE', `${route}/external-copies/GMAIL`, `${upstream}/external-copies/GMAIL`, undefined, 204, undefined],
  ] as const)('%s', async (_label, method, path, apiPath, body, status, answer) => {
    api.stub(method, apiPath, { status, ...(answer === undefined ? {} : { body: answer }) });
    const response = await mutate(jar, method, path, body);
    expect(response.status).toBe(status);
    if (answer !== undefined) expect(await response.json()).toEqual(answer);
    expect(callTo(method, apiPath)?.body).toEqual(body);
    expect(callTo(method, apiPath)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('streams the file of a person as the API sends it, and lets nobody keep it', async () => {
    const bytes = Buffer.from('PK-the-file');
    api.stub('GET', `${upstream}/file`, {
      status: 200,
      contentType: 'application/octet-stream',
      body: bytes,
      headers: { 'content-disposition': 'attachment; filename="datos-personales-PRI-12.zip"', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-store' },
    });
    const response = await send(jar, `${route}/file`);
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="datos-personales-PRI-12.zip"');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it('says why there is no file', async () => {
    api.stub('GET', `${upstream}/file`, { status: 409, code: 'PERSONAL_DATA_FILE_NOT_READY' });
    const refused = await send(jar, `${route}/file`);
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'PERSONAL_DATA_FILE_NOT_READY' } });
  });

  it.each([
    ['a list by a state that does not exist', 'GET', '/api/privacy/requests?state=ALL', undefined],
    ['a list that names a person in its address', 'GET', '/api/privacy/requests?email=ana@cliente.test', undefined],
    ['a request that is not an id', 'GET', '/api/privacy/requests/PRI-12', undefined],
    ['a kind that does not exist', 'POST', '/api/privacy/requests', { ...opened, kind: 'FORGET' }],
    ['one without an address', 'POST', '/api/privacy/requests', { ...opened, email: '' }],
    ['a day that is not one', 'POST', '/api/privacy/requests', { ...opened, askedOn: '04-01-2027' }],
    ['a field nobody knows', 'POST', '/api/privacy/requests', { ...opened, phone: '1' }],
    ['a search of one letter', 'POST', `${route}/person-search`, { text: 'a' }],
    ['a mark without its addresses', 'PUT', `${route}/person`, { contactIds: [CONTACT] }],
    ['a reason to keep that does not exist', 'PUT', `${route}/kept-tickets/${TICKET}`, { reason: 'IMPORTANT' }],
    ['a ticket that is not an id', 'PUT', `${route}/kept-tickets/IBU-12`, { reason: 'LEGAL_DUTY' }],
    ['a confirmation without the number', 'POST', `${route}/erasure/confirmation`, {}],
    ['a text longer than what fits', 'PUT', `${route}/extract`, { text: 'a'.repeat(20_001) }],
    ['a language the file is not written in', 'POST', `${route}/file`, { language: 'pt' }],
    ['the texts of a ticket that is not an id', 'GET', `${route}/internal-texts/IBU-12`, undefined],
    ['to unfreeze without telling the person', 'POST', `/api/privacy/frozen-contacts/${CONTACT}/unfreeze`, { personTold: false }],
    ['a correction of nobody', 'POST', `${route}/correction`, { email: 'ana@cliente.test' }],
    ['a correction of something else', 'POST', `${route}/correction`, { contactId: CONTACT, company: 'Andes' }],
    ['a destination that does not exist', 'PUT', `${route}/external-copies/NOTION`, undefined],
  ] as const)('refuses %s before it reaches the API, and does not repeat it', async (_label, method, path, body) => {
    const response = method === 'GET' ? await send(jar, path) : await mutate(jar, method, path, body);
    expect(response.status).toBe(422);
    if (body !== undefined) expect(await response.text()).not.toContain('ana@cliente.test');
    expect(api.calls).toEqual([]);
  });
});

/** ADR-0191 §6, §9: the periods are in both ways of installing, so a hosted panel answers them too (this one, `organization` unset). */
describe('how long the data is kept', () => {
  const terms = { ticketMonths: 24, auditMonths: 36, products: [{ productId: TICKET, ticketMonths: 36 }] };

  it('reads the periods, counts what new ones reach and passes the save with its confirmed number', async () => {
    api.stub('GET', '/v1/privacy/retention', { status: 200, body: { ...terms, version: 2 } });
    api.stub('POST', '/v1/privacy/retention/preview', { status: 200, body: { tickets: 4, discarded: 1 } });
    api.stub('PUT', '/v1/privacy/retention', { status: 200, body: { ...terms, version: 3 } });

    expect(await (await send(jar, '/api/privacy/retention')).json()).toEqual({ ...terms, version: 2 });
    expect(await (await mutate(jar, 'POST', '/api/privacy/retention/preview', terms)).json()).toEqual({ tickets: 4, discarded: 1 });
    expect(await (await mutate(jar, 'PUT', '/api/privacy/retention', { ...terms, expectedVersion: 2, confirmedTickets: 4 })).json()).toEqual({ ...terms, version: 3 });
    expect(callTo('POST', '/v1/privacy/retention/preview')?.body).toEqual(terms);
    expect(callTo('PUT', '/v1/privacy/retention')?.body).toEqual({ ...terms, expectedVersion: 2, confirmedTickets: 4 });
  });

  it('refuses what is not a save of the periods without asking the API, and passes on its refusals', async () => {
    for (const body of [terms, { ...terms, expectedVersion: 2, confirmedTickets: -1 }, { ...terms, expectedVersion: 2, confirmedTickets: 0, forever: true }, { ...terms, products: [{ productId: 'x', ticketMonths: 1 }], expectedVersion: 2, confirmedTickets: 0 }]) {
      expect((await mutate(jar, 'PUT', '/api/privacy/retention', body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
    api.stub('PUT', '/v1/privacy/retention', { status: 409, code: 'DATA_RETENTION_REACH_GREW' });
    const refused = await mutate(jar, 'PUT', '/api/privacy/retention', { ...terms, expectedVersion: 2, confirmedTickets: 0 });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'DATA_RETENTION_REACH_GREW' } });
  });
});
