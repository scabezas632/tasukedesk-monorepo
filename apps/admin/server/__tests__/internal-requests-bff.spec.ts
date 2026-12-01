import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * The routes of the BFF for internal requests (ADR-0110) as a browser meets them: the built Nuxt server against a stand-in for the API. They validate the SHAPE of a request,
 * pass it to the API through the SDK as the agent, and forward the answer or the Problem Details as they are. Which products take requests, who may open one, who is the
 * interlocutor and whether a ticket may be resolved with open dependencies are the API's to decide (golden rules 1, 6 and 9).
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

const PRODUCT = '1b1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const TARGET = '1b1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a02';
const TICKET = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a03';
const DEPENDENT = '2c1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a04';
const TOPIC = '4e1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05';
const AGENT = '5f1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('whether a product receives internal requests (ADR-0110 §1)', () => {
  it('reads the setting as the agent and answers it as it is', async () => {
    api.stub('GET', `/v1/products/${PRODUCT}/internal-requests`, { status: 200, body: { receivesInternalRequests: true } });
    const response = await send(jar, `/api/products/${PRODUCT}/internal-requests`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ receivesInternalRequests: true });
    expect(callTo('GET', `/v1/products/${PRODUCT}/internal-requests`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('saves it, answers 204, and forwards the refusal of anyone who does not administer the product', async () => {
    api.stub('PUT', `/v1/products/${PRODUCT}/internal-requests`, { status: 204 });
    const saved = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/internal-requests`, { receivesInternalRequests: false });
    expect(saved.status).toBe(204);
    expect(callTo('PUT', `/v1/products/${PRODUCT}/internal-requests`)?.body).toEqual({ receivesInternalRequests: false });

    api.stub('PUT', `/v1/products/${PRODUCT}/internal-requests`, { status: 403, code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' });
    const refused = await mutate(jar, 'PUT', `/api/products/${PRODUCT}/internal-requests`, { receivesInternalRequests: true });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'PRODUCT_ADMINISTRATION_NOT_ALLOWED' } });
  });

  it('refuses a value that is not a boolean, a field it does not know or a product that is not an id, without asking the API', async () => {
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/internal-requests`, { receivesInternalRequests: 'yes' })).status).toBe(422);
    expect((await mutate(jar, 'PUT', `/api/products/${PRODUCT}/internal-requests`, { receivesInternalRequests: true, extra: 1 })).status).toBe(422);
    expect((await send(jar, '/api/products/TI/internal-requests')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });
});

describe('the products that receive internal requests (ADR-0110 §2)', () => {
  it('lists them with their active topics as the API answers them', async () => {
    const targets = { items: [{ id: TARGET, name: 'TI', topics: [{ id: TOPIC, name: 'Redes', parentTopicId: null, depth: 1 }] }] };
    api.stub('GET', '/v1/internal-request-targets', { status: 200, body: targets });
    const response = await send(jar, '/api/internal-request-targets');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(targets);
  });
});

describe('opening an internal request from a ticket (ADR-0110 §2)', () => {
  const request = { targetProductId: TARGET, subject: 'VPN caída', description: 'No conecta desde ayer', topicId: TOPIC };

  it('passes the request on as the agent and answers the new ticket', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/internal-requests`, { status: 201, body: { id: DEPENDENT, number: 'TI-4' } });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/internal-requests`, request);
    expect(response.status).toBe(200); // the BFF answers what it created as every route of the panel does
    expect(await response.json()).toEqual({ id: DEPENDENT, number: 'TI-4' });
    expect(callTo('POST', `/v1/tickets/${TICKET}/internal-requests`)?.body).toEqual(request);
  });

  it('refuses a malformed request without asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/internal-requests`, { ...request, targetProductId: 'TI' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/internal-requests`, { ...request, subject: '' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/internal-requests`, { ...request, messages: [] })).status).toBe(422);
    expect((await mutate(jar, 'POST', '/api/tickets/IBU-7/internal-requests', request)).status).toBe(422);
    expect((await send(jar, `/api/tickets/${TICKET}/internal-requests`, { method: 'POST' })).status).toBe(403);
    expect(api.calls).toHaveLength(0);
  });

  it.each([
    [422, 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE'],
    [422, 'TOPIC_NOT_AVAILABLE'],
    [409, 'TICKET_NOT_MODIFIABLE'],
    [404, 'TICKET_NOT_FOUND'],
  ])('forwards %s %s', async (status, code) => {
    api.stub('POST', `/v1/tickets/${TICKET}/internal-requests`, { status, code });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/internal-requests`, request);
    expect(response.status).toBe(status);
    expect(await response.json()).toMatchObject({ data: { code } });
  });
});

describe('the dependencies of a ticket and their conversation (ADR-0110 §4, §5)', () => {
  const dependency = {
    ticketId: DEPENDENT,
    number: 'TI-4',
    productId: TARGET,
    productName: 'TI',
    subject: 'VPN caída',
    statusId: TOPIC,
    statusCategory: 'WAITING_CUSTOMER',
    discarded: false,
    openedBy: AGENT,
    openedAt: '2026-11-12T10:00:00.000Z',
    resolvedAt: null,
    interlocutor: { agentId: AGENT, displayName: 'Ada Agent' },
    canReply: true,
    messages: [{ id: TOPIC, author: { kind: 'PRODUCT', agentId: null, displayName: 'TI' }, body: '¿Desde qué red?', bodyFormat: 'PLAIN', createdAt: '2026-11-12T11:00:00.000Z' }],
    earlierMessagesOmitted: false,
  };

  it('reads the dependencies as the agent and answers them as they are', async () => {
    api.stub('GET', `/v1/tickets/${TICKET}/dependencies`, { status: 200, body: { items: [dependency] } });
    const response = await send(jar, `/api/tickets/${TICKET}/dependencies`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ items: [dependency] });
  });

  it('reads where a dependent ticket came from', async () => {
    const origin = { origin: { number: 'IBU-1042', productId: PRODUCT, productName: 'iBuilder', interlocutor: { agentId: AGENT, displayName: 'Ada Agent' }, ticket: null } };
    api.stub('GET', `/v1/tickets/${DEPENDENT}/dependency-origin`, { status: 200, body: origin });
    const response = await send(jar, `/api/tickets/${DEPENDENT}/dependency-origin`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(origin);
  });

  it('sends the interlocutor message to the dependent ticket and answers its id', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { status: 201, body: { messageId: TOPIC } });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { body: 'Desde la oficina' });
    expect(response.status).toBe(200); // the BFF answers what it created as every route of the panel does
    expect(await response.json()).toEqual({ messageId: TOPIC });
    expect(callTo('POST', `/v1/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`)?.body).toEqual({ body: 'Desde la oficina' });
  });

  it('refuses an empty message, a visibility or a ticket that is not an id, without asking the API', async () => {
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { body: ' ' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { body: 'x', visibility: 'INTERNAL' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/${TICKET}/dependencies/TI-4/messages`, { body: 'x' })).status).toBe(422);
    expect((await mutate(jar, 'POST', `/api/tickets/IBU-7/dependencies/${DEPENDENT}/messages`, { body: 'x' })).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('forwards the refusal of anyone who is not the interlocutor', async () => {
    api.stub('POST', `/v1/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { status: 403, code: 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED' });
    const response = await mutate(jar, 'POST', `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/messages`, { body: 'Hola' });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED' } });
  });
});

describe('a file of the conversation of a request (ADR-0110 §5)', () => {
  const FILE = '6a1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
  const path = `/v1/tickets/${TICKET}/dependencies/${DEPENDENT}/attachments/${FILE}`;

  it('streams it through as the agent, with its headers, asking for the preview when the panel does', async () => {
    api.stub('GET', `${path}?disposition=inline`, { status: 200, body: 'PNG-BYTES', contentType: 'image/png' });
    const response = await send(jar, `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/attachments/${FILE}?disposition=inline`);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(await response.text()).toBe('PNG-BYTES');
    expect(callTo('GET', `${path}?disposition=inline`)?.headers.authorization).toMatch(/^Bearer /);
  });

  it('forwards a refusal as a problem with no file headers, and refuses what is not an id before calling the API', async () => {
    api.stub('GET', path, { status: 404, code: 'TICKET_NOT_FOUND' });
    const refused = await send(jar, `/api/tickets/${TICKET}/dependencies/${DEPENDENT}/attachments/${FILE}`);
    expect(refused.status).toBe(404);
    expect(refused.headers.get('content-disposition')).toBeNull();
    api.clearCalls();
    expect((await send(jar, `/api/tickets/${TICKET}/dependencies/not-an-id/attachments/${FILE}`)).status).toBe(422);
    expect(api.calls).toEqual([]);
  });
});

describe('a change of status with open dependencies (ADR-0110 §3)', () => {
  const STATUS = '6a1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';

  it('forwards the refusal with the open dependencies, and passes the confirmation on', async () => {
    const openDependencies = [{ ticketId: DEPENDENT, number: 'TI-4', productId: TARGET }];
    api.stub('POST', `/v1/tickets/${TICKET}/transitions`, { status: 409, code: 'TICKET_HAS_OPEN_DEPENDENCIES', members: { openDependencies } });
    const refused = await mutate(jar, 'POST', `/api/tickets/${TICKET}/transitions`, { statusId: STATUS });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ data: { code: 'TICKET_HAS_OPEN_DEPENDENCIES', openDependencies } });

    api.stub('POST', `/v1/tickets/${TICKET}/transitions`, { status: 200, body: { ticketId: TICKET, statusId: STATUS } });
    const confirmed = await mutate(jar, 'POST', `/api/tickets/${TICKET}/transitions`, { statusId: STATUS, confirmOpenDependencies: true });
    expect(confirmed.status).toBe(200);
    expect(api.calls.at(-1)?.body).toEqual({ statusId: STATUS, confirmOpenDependencies: true });
  });
});
