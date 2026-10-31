import { fileURLToPath } from 'node:url';
import { fetch, setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the quick replies' configuration pages (ADR-0080 §9) as the panel meets them: the built Nuxt server against a stand-in for the API. They check the SHAPE of a
 * request, pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are; who may manage which reply is the API's to judge.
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
const TEAM = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const REPLY = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const FILE = '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const TICKET = '4e1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const ESCALATION = '5f1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);
const reply = { productId: PRODUCT, scope: 'TEAM', teamId: TEAM, usage: 'ANY', title: 'Reembolso', shortcut: 'reembolso', topicIds: [], text: 'Hola {{contact.firstName}}' };

describe('the quick replies of a configuration page (ADR-0080)', () => {
  it('lists the replies of one owner, archived ones on request', async () => {
    const list = { items: [] };
    api.stub('GET', `/v1/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=${TEAM}&includeArchived=true`, { status: 200, body: list });
    const response = await send(jar, `/api/canned-responses/managed?productId=${PRODUCT}&scope=TEAM&teamId=${TEAM}&includeArchived=true`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    api.stub('GET', `/v1/canned-responses/managed?productId=${PRODUCT}&scope=PERSONAL`, { status: 200, body: list });
    expect((await send(jar, `/api/canned-responses/managed?productId=${PRODUCT}&scope=PERSONAL`)).status).toBe(200);
  });

  it('creates a reply with the request of the agent, and answers its id', async () => {
    api.stub('POST', '/v1/canned-responses', { status: 201, body: { id: REPLY } });
    const response = await mutate(jar, 'POST', '/api/canned-responses', reply);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: REPLY });
    expect(callTo('POST', '/v1/canned-responses')?.body).toEqual(reply);
  });

  it('changes, archives, restores and deletes a reply, answering 204', async () => {
    const change = { title: 'Reembolso total', shortcut: null, usage: 'INTERNAL_ONLY', topicIds: [], text: 'Hola' };
    for (const [method, path] of [['PATCH', ''], ['POST', '/archive'], ['POST', '/restore'], ['DELETE', '']] as const) api.stub(method, `/v1/canned-responses/${REPLY}${path}`, { status: 204 });
    expect((await mutate(jar, 'PATCH', `/api/canned-responses/${REPLY}`, change)).status).toBe(204);
    expect(callTo('PATCH', `/v1/canned-responses/${REPLY}`)?.body).toEqual(change);
    expect((await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/archive`)).status).toBe(204);
    expect((await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/restore`)).status).toBe(204);
    expect((await mutate(jar, 'DELETE', `/api/canned-responses/${REPLY}`)).status).toBe(204);
    expect(callTo('DELETE', `/v1/canned-responses/${REPLY}`)).toBeDefined();
  });

  it('reads the history of a reply and removes one of its files', async () => {
    const history = { items: [{ change: 'CREATED', actor: { type: 'AGENT', id: TEAM }, occurredAt: '2026-10-22T12:00:00.000Z' }] };
    api.stub('GET', `/v1/canned-responses/${REPLY}/history`, { status: 200, body: history });
    api.stub('DELETE', `/v1/canned-responses/${REPLY}/attachments/${FILE}`, { status: 204 });
    expect(await (await send(jar, `/api/canned-responses/${REPLY}/history`)).json()).toEqual(history);
    expect((await mutate(jar, 'DELETE', `/api/canned-responses/${REPLY}/attachments/${FILE}`)).status).toBe(204);
  });

  it('streams one of a reply\'s files through with its headers, asking for the preview when the panel does', async () => {
    api.stub('GET', `/v1/canned-responses/${REPLY}/attachments/${FILE}?disposition=inline`, { status: 200, body: 'PNG-BYTES', contentType: 'image/png' });
    const response = await send(jar, `/api/canned-responses/${REPLY}/attachments/${FILE}?disposition=inline`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe('PNG-BYTES');
    expect(callTo('GET', `/v1/canned-responses/${REPLY}/attachments/${FILE}?disposition=inline`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards a file the scanner holds back as a problem, with no file headers, and refuses what is not an id', async () => {
    api.stub('GET', `/v1/canned-responses/${REPLY}/attachments/${FILE}`, { status: 409, code: 'ATTACHMENT_NOT_AVAILABLE' });
    const held = await send(jar, `/api/canned-responses/${REPLY}/attachments/${FILE}`);
    expect(held.status).toBe(409);
    expect(held.headers.get('content-disposition')).toBeNull();
    expect(await held.json()).toMatchObject({ data: { code: 'ATTACHMENT_NOT_AVAILABLE' } });
    api.clearCalls();
    expect((await send(jar, `/api/canned-responses/${REPLY}/attachments/file`)).status).toBe(422);
    expect((await send(jar, `/api/canned-responses/${REPLY}/attachments/${FILE}?disposition=raw`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['a field it does not know', { ...reply, extra: true }],
    ['a scope it does not know', { ...reply, scope: 'GLOBAL' }],
    ['no title', { ...reply, title: undefined }],
    ['a text far longer than the API reads', { ...reply, text: 'x'.repeat(20_001) }],
    ['a product that is not an id', { ...reply, productId: 'acme' }],
  ])('refuses a reply with %s before it reaches the API', async (_label, body) => {
    const response = await mutate(jar, 'POST', '/api/canned-responses', body);
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ data: { code: 'VALIDATION_FAILED' } });
    expect(api.calls).toHaveLength(0);
  });

  it('refuses ids that are not ids, a list without its owner, and an upload without a file', async () => {
    expect((await send(jar, '/api/canned-responses/managed?scope=PRODUCT')).status).toBe(422);
    expect((await send(jar, `/api/canned-responses/managed?productId=${PRODUCT}&scope=PRODUCT&secret=1`)).status).toBe(422);
    expect((await mutate(jar, 'PATCH', '/api/canned-responses/reembolso', { title: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/canned-responses/reembolso/archive')).status).toBe(422);
    expect((await send(jar, '/api/canned-responses/reembolso/history')).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `/api/canned-responses/${REPLY}/attachments/file`)).status).toBe(422);
    const upload = await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/attachments`, {});
    expect(upload.status).toBe(422);
    expect(await upload.json()).toMatchObject({ data: { code: 'INVALID_ATTACHMENT' } });
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    ['INVALID_CANNED_RESPONSE', 422, 'POST', '/canned-responses', reply],
    ['CANNED_RESPONSE_NAME_TAKEN', 409, 'POST', '/canned-responses', reply],
    ['CANNED_RESPONSE_LIMIT_REACHED', 409, 'POST', '/canned-responses', reply],
    ['CANNED_RESPONSE_ARCHIVED', 409, 'PATCH', `/canned-responses/${REPLY}`, { title: 'x' }],
    ['CANNED_RESPONSE_NOT_ARCHIVED', 409, 'DELETE', `/canned-responses/${REPLY}`, undefined],
    ['CANNED_RESPONSE_NOT_ALLOWED', 403, 'POST', `/canned-responses/${REPLY}/archive`, undefined],
    ['CANNED_RESPONSE_NOT_FOUND', 404, 'POST', `/canned-responses/${REPLY}/restore`, undefined],
  ] as const)('forwards %s with its status and its field, so the panel can say why in words', async (code, status, method, path, body) => {
    api.stub(method, `/v1${path}`, { status, code, field: 'title', reason: 'TOO_LONG' });
    const response = await mutate(jar, method, `/api${path}`, body);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code, field: 'title', reason: 'TOO_LONG' } });
  });

  it.each([
    ['GET', `/canned-responses/managed?productId=${PRODUCT}&scope=PRODUCT`],
    ['POST', '/canned-responses'],
    ['PATCH', `/canned-responses/${REPLY}`],
  ])('%s %s without a session answers 401 and asks nothing of the API', async (method, path) => {
    const response = await fetch(`/api${path}`, { method, headers: method === 'GET' ? {} : { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': 'application/json' }, ...(method === 'GET' ? {} : { body: '{}' }) });
    expect(response.status).toBe(401);
    expect(api.calls).toHaveLength(0);
  });

  it('offers the replies of a composer with the filters of the picker, and refuses an unknown composer or filter', async () => {
    const offered = { items: [] };
    api.stub('GET', `/v1/canned-responses?composer=CUSTOMER_REPLY&ticketId=${TICKET}&q=reem&scope=TEAM&teamId=${TEAM}`, { status: 200, body: offered });
    const response = await send(jar, `/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=${TICKET}&q=reem&scope=TEAM&teamId=${TEAM}`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(offered);
    api.stub('GET', `/v1/canned-responses?composer=ESCALATION_NOTE&escalationId=${ESCALATION}`, { status: 200, body: offered });
    expect((await send(jar, `/api/canned-responses?composer=ESCALATION_NOTE&escalationId=${ESCALATION}`)).status).toBe(200);
    api.clearCalls();
    expect((await send(jar, `/api/canned-responses?composer=MACRO&ticketId=${TICKET}`)).status).toBe(422);
    expect((await send(jar, `/api/canned-responses?composer=INTERNAL_NOTE&ticketId=${TICKET}&secret=1`)).status).toBe(422);
    expect((await send(jar, `/api/canned-responses?composer=INTERNAL_NOTE&ticketId=${TICKET}&q=${'x'.repeat(201)}`)).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('renders a reply for a composer, answering its text and the pending copies of its files', async () => {
    const rendered = { cannedResponseId: REPLY, text: 'Hola Jane', attachments: [{ id: FILE, fileName: 'guia.pdf', size: 3, scanStatus: 'CLEAN' }], skipped: [] };
    api.stub('POST', `/v1/canned-responses/${REPLY}/render`, { status: 200, body: rendered });
    const response = await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/render`, { composer: 'CUSTOMER_REPLY', ticketId: TICKET });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(rendered);
    expect(callTo('POST', `/v1/canned-responses/${REPLY}/render`)?.body).toEqual({ composer: 'CUSTOMER_REPLY', ticketId: TICKET });
    api.clearCalls();
    expect((await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/render`, { composer: 'CUSTOMER_REPLY', ticketId: TICKET, text: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/canned-responses/reembolso/render', { composer: 'CUSTOMER_REPLY', ticketId: TICKET })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards a refused render with its code', async () => {
    api.stub('POST', `/v1/canned-responses/${REPLY}/render`, { status: 409, code: 'CANNED_RESPONSE_INTERNAL_ONLY' });
    const response = await mutate(jar, 'POST', `/api/canned-responses/${REPLY}/render`, { composer: 'CUSTOMER_REPLY', ticketId: TICKET });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ data: { code: 'CANNED_RESPONSE_INTERNAL_ONLY' } });
  });

  it('refuses a write without the CSRF header', async () => {
    const response = await send(jar, `/api/canned-responses/${REPLY}`, { method: 'PATCH', body: JSON.stringify({ title: 'x' }), headers: { 'content-type': 'application/json' } });
    expect(response.status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });
});

/**
 * The signature's own files (ADR-0087 §5), beside the quick replies' because the editor uploads both the same way: listed, added and removed by the product's
 * administrator, read by any agent of the product for the preview and a reply's signature. The API judges who and what.
 */
describe('the files of the product signature (ADR-0087 §5)', () => {
  const files = `/reply-settings/signature-attachments`;
  const v1 = `/v1/products/${PRODUCT}${files}`;
  const bff = `/api/products/${PRODUCT}${files}`;

  it('lists the files of the signature as the API answers them', async () => {
    const list = { items: [{ id: FILE, fileName: 'logo.png', size: 3, scanStatus: 'CLEAN' }] };
    api.stub('GET', v1, { status: 200, body: list });
    const response = await send(jar, bff);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(list);
    expect(callTo('GET', v1)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('shows a file inline as an image that can neither run nor be cached, asking the API for the preview', async () => {
    api.stub('GET', `${v1}/${FILE}?disposition=inline`, { status: 200, body: 'PNG-BYTES', contentType: 'image/png' });
    const response = await send(jar, `${bff}/${FILE}?disposition=inline`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).toBe('PNG-BYTES');
  });

  it('removes a file, and forwards the refusal of one the signature still shows with its reason', async () => {
    api.stub('DELETE', `${v1}/${FILE}`, { status: 204 });
    expect((await mutate(jar, 'DELETE', `${bff}/${FILE}`)).status).toBe(204);
    expect(callTo('DELETE', `${v1}/${FILE}`)).toBeDefined();
    api.stub('DELETE', `${v1}/${FILE}`, { status: 422, code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason: 'ATTACHMENT_IN_USE' });
    const refused = await mutate(jar, 'DELETE', `${bff}/${FILE}`);
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason: 'ATTACHMENT_IN_USE' } });
  });

  it('forwards a file the scanner holds back as a problem, with no file headers', async () => {
    api.stub('GET', `${v1}/${FILE}?disposition=inline`, { status: 409, code: 'ATTACHMENT_NOT_AVAILABLE' });
    const held = await send(jar, `${bff}/${FILE}?disposition=inline`);
    expect(held.status).toBe(409);
    expect(held.headers.get('content-disposition')).toBeNull();
    expect(await held.json()).toMatchObject({ data: { code: 'ATTACHMENT_NOT_AVAILABLE' } });
  });

  it('forwards a file its retention purged as a 410 problem, with no file headers (the thread then shows the image\'s label)', async () => {
    api.stub('GET', `${v1}/${FILE}?disposition=inline`, { status: 410, code: 'ATTACHMENT_EXPIRED' });
    const gone = await send(jar, `${bff}/${FILE}?disposition=inline`);
    expect(gone.status).toBe(410);
    expect(gone.headers.get('content-disposition')).toBeNull();
    expect(await gone.json()).toMatchObject({ data: { code: 'ATTACHMENT_EXPIRED' } });
  });

  it('refuses ids that are not ids, an unknown disposition and an upload without a file before asking the API', async () => {
    expect((await send(jar, `/api/products/acme${files}`)).status).toBe(422);
    expect((await send(jar, `${bff}/logo`)).status).toBe(422);
    expect((await send(jar, `${bff}/${FILE}?disposition=raw`)).status).toBe(422);
    expect((await mutate(jar, 'DELETE', `${bff}/logo`)).status).toBe(422);
    const upload = await mutate(jar, 'POST', bff, {});
    expect(upload.status).toBe(422);
    expect(await upload.json()).toMatchObject({ data: { code: 'INVALID_ATTACHMENT' } });
    expect(api.calls).toHaveLength(0);
  });
});
