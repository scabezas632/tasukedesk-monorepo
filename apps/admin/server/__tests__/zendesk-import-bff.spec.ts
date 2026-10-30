import { fileURLToPath } from 'node:url';
import { setup } from '@nuxt/test-utils/e2e';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { login, mutate, panelOrigin, send } from './support/browser';
import type { Jar } from './support/browser';
import { startFakeApi } from './support/fake-api';
import { PANEL_SETUP_TIMEOUT_MS, panelTestEnv } from './support/panel-env';

/**
 * ADR-0079: the routes of «Importar desde Zendesk», the built Nuxt server against a stand-in for the API. They check the SHAPE of a request, pass it to the API through the SDK as the
 * agent and forward the answer or the Problem Details as they are. Who may import (TENANT_ADMIN) is the API's decision; the API token goes to the API once and never comes back.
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

const RUN = '7a1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a21';
const PRODUCT = '1b0f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a01';
const TEAM = '6a5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a07';
const STATUS = '5f4f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a06';
const CONNECTION = { subdomain: 'acme', email: 'admin@acme.test', requestsPerMinute: 200, connectedAt: '2026-10-23T10:00:00.000Z', lastTest: { at: '2026-10-23T10:00:00.000Z', outcome: 'OK' } };
const MAPPING = { brands: { '360001': { productId: PRODUCT, mailboxAddress: 'support@acme.test' } }, groups: { '200': TEAM }, customStatuses: { '300': STATUS }, priorities: { urgent: 'HIGH' } };
const RUN_BODY = { id: RUN, state: 'RUNNING', phase: 'IMPORTING', dryRun: false, includeClosed: false };

let jar: Jar;
beforeEach(async () => {
  api.reset();
  jar = await login();
  api.clearCalls();
});

const callTo = (method: string, path: string) => api.calls.find((call) => call.method === method && call.path === path);

describe('the Zendesk connection', () => {
  it('reads the connection field by field, so nothing the panel does not name reaches the browser', async () => {
    api.stub('GET', '/v1/imports/zendesk/connection', { status: 200, body: { connection: { ...CONNECTION, apiToken: 'CANARY' } } });

    const response = await send(jar, '/api/imports/zendesk/connection');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ connection: CONNECTION });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(callTo('GET', '/v1/imports/zendesk/connection')?.headers.authorization).toMatch(/^Bearer /);
  });

  it('passes the credentials to the API once and never answers the token back', async () => {
    api.stub('PUT', '/v1/imports/zendesk/connection', { status: 200, body: { ...CONNECTION, apiToken: 'CANARY' } });
    const body = { subdomain: 'acme', email: 'admin@acme.test', apiToken: 'zd-CANARY', requestsPerMinute: 120 };

    const response = await mutate(jar, 'PUT', '/api/imports/zendesk/connection', body);

    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain('CANARY');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(callTo('PUT', '/v1/imports/zendesk/connection')?.body).toEqual(body);
  });

  it('forwards a refused connection with its field and reason, and a missing sealing key, as the API answers them', async () => {
    api.stub('PUT', '/v1/imports/zendesk/connection', { status: 422, code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken', reason: 'NOT_ADMIN' });
    const refused = await mutate(jar, 'PUT', '/api/imports/zendesk/connection', { subdomain: 'acme', email: 'admin@acme.test', apiToken: 't' });
    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken', reason: 'NOT_ADMIN' } });

    api.stub('PUT', '/v1/imports/zendesk/connection', { status: 409, code: 'SECRET_SEALING_NOT_CONFIGURED' });
    const unsealed = await mutate(jar, 'PUT', '/api/imports/zendesk/connection', { subdomain: 'acme', email: 'admin@acme.test', apiToken: 't' });
    expect(unsealed.status).toBe(409);
    expect(await unsealed.json()).toMatchObject({ data: { code: 'SECRET_SEALING_NOT_CONFIGURED' } });
  });

  it('refuses malformed credentials without asking the API', async () => {
    for (const body of [
      { subdomain: 'acme', email: 'admin@acme.test' },
      { subdomain: '', email: 'admin@acme.test', apiToken: 't' },
      { subdomain: 'acme', email: 'admin@acme.test', apiToken: 't', requestsPerMinute: 0 },
      { subdomain: 'acme', email: 'admin@acme.test', apiToken: 't', requestsPerMinute: 2501 },
      { subdomain: 'acme', email: 'admin@acme.test', apiToken: 't', password: 'x' },
    ]) {
      expect((await mutate(jar, 'PUT', '/api/imports/zendesk/connection', body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('tests the stored credentials again, disconnects, and reads the catalog through the API', async () => {
    api.stub('POST', '/v1/imports/zendesk/connection/test', { status: 200, body: CONNECTION });
    api.stub('DELETE', '/v1/imports/zendesk/connection', { status: 204 });
    const catalog = { brands: [{ id: '360001', name: 'Acme' }], groups: [{ id: '200', name: 'Tier 2' }], customStatuses: [{ id: '300', name: 'Waiting', category: 'pending' }] };
    api.stub('GET', '/v1/imports/zendesk/catalog', { status: 200, body: catalog });

    const tested = await mutate(jar, 'POST', '/api/imports/zendesk/connection/test');
    const disconnected = await mutate(jar, 'DELETE', '/api/imports/zendesk/connection');
    const read = await send(jar, '/api/imports/zendesk/catalog');

    expect(await tested.json()).toEqual(CONNECTION);
    expect(disconnected.status).toBe(204);
    expect(callTo('DELETE', '/v1/imports/zendesk/connection')).toBeDefined();
    expect(await read.json()).toEqual(catalog);
  });

  it('forwards the answer of a Zendesk the API cannot read as it is', async () => {
    api.stub('GET', '/v1/imports/zendesk/catalog', { status: 502, code: 'ZENDESK_UNEXPECTED_RESPONSE' });

    const response = await send(jar, '/api/imports/zendesk/catalog');

    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ data: { code: 'ZENDESK_UNEXPECTED_RESPONSE' } });
  });
});

describe('the mapping of the import', () => {
  it('reads the setup and saves the mapping of the editor whole', async () => {
    const setupBody = { complete: true, finishedAt: null, mapping: MAPPING, updatedAt: '2026-10-23T11:00:00.000Z' };
    api.stub('GET', '/v1/imports/zendesk/setup', { status: 200, body: { setup: null } });
    api.stub('PUT', '/v1/imports/zendesk/setup', { status: 200, body: setupBody });

    expect(await (await send(jar, '/api/imports/zendesk/setup')).json()).toEqual({ setup: null });
    const saved = await mutate(jar, 'PUT', '/api/imports/zendesk/setup', { mapping: MAPPING });

    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual(setupBody);
    expect(callTo('PUT', '/v1/imports/zendesk/setup')?.body).toEqual({ mapping: MAPPING });
  });

  it('forwards a refused mapping with the section and the reason', async () => {
    api.stub('PUT', '/v1/imports/zendesk/setup', { status: 422, code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'MAILBOX_NOT_CONNECTED' });

    const refused = await mutate(jar, 'PUT', '/api/imports/zendesk/setup', { mapping: MAPPING });

    expect(refused.status).toBe(422);
    expect(await refused.json()).toMatchObject({ data: { code: 'ZENDESK_IMPORT_SETUP_REFUSED', field: 'brands', reason: 'MAILBOX_NOT_CONNECTED' } });
  });

  it('refuses a malformed mapping without asking the API', async () => {
    for (const mapping of [
      {},
      { brands: { acme: { productId: PRODUCT, mailboxAddress: 'support@acme.test' } } },
      { brands: { '1': { productId: 'p1', mailboxAddress: 'support@acme.test' } } },
      { brands: {}, groups: { '1': 'team' } },
      { brands: {}, priorities: { urgent: 'CRITICAL' } },
      { brands: {}, priorities: { blocker: 'HIGH' } },
      { brands: {}, tags: {} },
    ]) {
      expect((await mutate(jar, 'PUT', '/api/imports/zendesk/setup', { mapping })).status, JSON.stringify(mapping)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('imports a mapping file of the command as it is, and refuses one over the size cap before reading it', async () => {
    api.stub('POST', '/v1/imports/zendesk/setup/import', { status: 200, body: { complete: true, finishedAt: null, mapping: MAPPING, updatedAt: '2026-10-23T11:00:00.000Z' } });

    const imported = await mutate(jar, 'POST', '/api/imports/zendesk/setup/import', MAPPING);
    expect(imported.status).toBe(200);
    expect(callTo('POST', '/v1/imports/zendesk/setup/import')?.body).toEqual(MAPPING);

    api.clearCalls();
    const huge = { brands: { '1': { productId: PRODUCT, mailboxAddress: 'support@acme.test' } }, padding: 'x'.repeat(300 * 1024) };
    const tooLarge = await mutate(jar, 'POST', '/api/imports/zendesk/setup/import', huge);
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ data: { code: 'ZENDESK_MAPPING_TOO_LARGE' } });
    expect(api.calls).toHaveLength(0);
  });

  // P5 review: a body sent in chunks has no content-length; the cap holds on the bytes actually read instead of refusing every such body.
  it('imports a mapping file sent in chunks (no content-length) under the cap, and refuses one over it once the cap is read', async () => {
    api.stub('POST', '/v1/imports/zendesk/setup/import', { status: 200, body: { complete: true, finishedAt: null, mapping: MAPPING, updatedAt: '2026-10-23T11:00:00.000Z' } });
    const chunked = (text: string) => {
      const bytes = new TextEncoder().encode(text);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let at = 0; at < bytes.length; at += 64 * 1024) controller.enqueue(bytes.slice(at, at + 64 * 1024));
          controller.close();
        },
      });
      return send(jar, '/api/imports/zendesk/setup/import', { method: 'POST', body, duplex: 'half', headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': 'application/json' } } as RequestInit);
    };

    const imported = await chunked(JSON.stringify(MAPPING));
    expect(imported.status).toBe(200);
    expect(callTo('POST', '/v1/imports/zendesk/setup/import')?.body).toEqual(MAPPING);

    api.clearCalls();
    const tooLarge = await chunked(JSON.stringify({ ...MAPPING, padding: 'x'.repeat(300 * 1024) }));
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({ data: { code: 'ZENDESK_MAPPING_TOO_LARGE' } });
    expect(api.calls).toHaveLength(0);
  });

  // Review advisory: a body that is not JSON, or no body at all, is refused as unreadable without asking the API.
  it('refuses a mapping file that is not JSON, or an empty body, as unreadable without asking the API', async () => {
    for (const body of ['not json', '{"brands":', '']) {
      const response = await send(jar, '/api/imports/zendesk/setup/import', { method: 'POST', body, headers: { origin: panelOrigin(), 'x-tasuke-csrf': '1', 'content-type': 'application/json' } });
      expect(response.status, JSON.stringify(body)).toBe(400);
      expect(await response.json()).toMatchObject({ data: { code: 'ZENDESK_MAPPING_UNREADABLE' } });
    }
    expect(api.calls).toHaveLength(0);
  });

  it('answers the export of the mapping as a download with fixed headers', async () => {
    api.stub('GET', '/v1/imports/zendesk/setup/export', { status: 200, body: MAPPING });

    const response = await send(jar, '/api/imports/zendesk/setup/export');

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('content-disposition')).toBe('attachment; filename="zendesk-mapping.json"');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(JSON.parse(await response.text())).toEqual(MAPPING);
  });

  // P5 review: one read of the organization's targets, which the organization administrator may make without a role in any product (ADR-0038).
  it('reads the targets of the mapping field by field, and forwards a refusal', async () => {
    const product = { id: PRODUCT, name: 'Acme', prefix: 'ACM', mailboxes: [{ address: 'support@acme.test' }], teams: [{ id: TEAM, name: 'Tier 2' }], statuses: [{ id: STATUS, name: 'Waiting', category: 'ON_HOLD' }] };
    api.stub('GET', '/v1/imports/zendesk/targets', { status: 200, body: { products: [{ ...product, teams: [{ id: TEAM, name: 'Tier 2', memberIds: ['agent-1'] }], extra: 'x' }] } });

    const response = await send(jar, '/api/imports/zendesk/targets');

    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ products: [product] });

    api.stub('GET', '/v1/imports/zendesk/targets', { status: 403, code: 'INSUFFICIENT_ROLE' });
    const refused = await send(jar, '/api/imports/zendesk/targets');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });
});

describe('the runs of the import', () => {
  it('starts a preview or an import with its options, and forwards a run already active', async () => {
    api.stub('POST', '/v1/imports/zendesk/runs', { status: 201, body: { run: RUN_BODY, resumedFromRunId: null } });

    const started = await mutate(jar, 'POST', '/api/imports/zendesk/runs', { dryRun: false, includeClosed: true });
    expect(await started.json()).toEqual({ run: RUN_BODY, resumedFromRunId: null });
    expect(callTo('POST', '/v1/imports/zendesk/runs')?.body).toEqual({ dryRun: false, includeClosed: true });

    api.stub('POST', '/v1/imports/zendesk/runs', { status: 409, code: 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE' });
    const busy = await mutate(jar, 'POST', '/api/imports/zendesk/runs', { dryRun: true });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({ data: { code: 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE' } });
  });

  it('forwards a created-since cutoff as an ISO 8601 date-time', async () => {
    api.stub('POST', '/v1/imports/zendesk/runs', { status: 201, body: { run: RUN_BODY, resumedFromRunId: null } });

    expect((await mutate(jar, 'POST', '/api/imports/zendesk/runs', { dryRun: false, createdSince: '2025-06-01T03:00:00.000Z' })).ok).toBe(true);
    expect(callTo('POST', '/v1/imports/zendesk/runs')?.body).toEqual({ dryRun: false, createdSince: '2025-06-01T03:00:00.000Z' });
  });

  it('refuses a malformed start without asking the API', async () => {
    for (const body of [{}, { dryRun: 'yes' }, { dryRun: true, includeClosed: 'no' }, { dryRun: true, startTime: '2026-01-01' }, { dryRun: false, createdSince: '2025-06-01' }, { dryRun: false, createdSince: null }]) {
      expect((await mutate(jar, 'POST', '/api/imports/zendesk/runs', body)).status, JSON.stringify(body)).toBe(422);
    }
    expect(api.calls).toHaveLength(0);
  });

  it('reads the current run, one run, the list of runs and cancels a run through the API', async () => {
    api.stub('GET', '/v1/imports/zendesk/runs/current', { status: 200, body: { run: RUN_BODY } });
    api.stub('GET', `/v1/imports/zendesk/runs/${RUN}`, { status: 200, body: RUN_BODY });
    api.stub('GET', '/v1/imports/zendesk/runs?limit=10&cursor=c1', { status: 200, body: { items: [RUN_BODY], nextCursor: null } });
    api.stub('POST', `/v1/imports/zendesk/runs/${RUN}/cancel`, { status: 200, body: { ...RUN_BODY, cancelRequested: true } });

    expect(await (await send(jar, '/api/imports/zendesk/runs/current')).json()).toEqual({ run: RUN_BODY });
    expect(await (await send(jar, `/api/imports/zendesk/runs/${RUN}`)).json()).toEqual(RUN_BODY);
    expect(await (await send(jar, '/api/imports/zendesk/runs?limit=10&cursor=c1')).json()).toEqual({ items: [RUN_BODY], nextCursor: null });
    expect(await (await mutate(jar, 'POST', `/api/imports/zendesk/runs/${RUN}/cancel`)).json()).toMatchObject({ cancelRequested: true });
  });

  it('passes the filters and the page of the items to the API, and refuses any other value', async () => {
    const page = { items: [{ zendeskId: '42', outcome: 'rejected', reason: 'no_requester', attachmentsSkipped: [] }], nextCursor: 'c2' };
    api.stub('GET', `/v1/imports/zendesk/runs/${RUN}/items?limit=25&cursor=c1&outcome=rejected&reason=no_requester`, { status: 200, body: page });

    const response = await send(jar, `/api/imports/zendesk/runs/${RUN}/items?limit=25&cursor=c1&outcome=rejected&reason=no_requester`);
    expect(await response.json()).toEqual(page);

    api.clearCalls();
    for (const query of ['outcome=lost', 'reason=No%20Requester', 'limit=500', 'tenant=x']) {
      expect((await send(jar, `/api/imports/zendesk/runs/${RUN}/items?${query}`)).status, query).toBe(422);
    }
    expect((await send(jar, '/api/imports/zendesk/runs/run-1/items')).status).toBe(422);
    expect(api.calls).toHaveLength(0);
  });

  it('answers the report as a download with fixed headers, in CSV or JSON', async () => {
    api.stub('GET', `/v1/imports/zendesk/runs/${RUN}/report?format=csv`, { status: 200, body: 'zendeskId,number,outcome\n42,ACM-1,imported\n', contentType: 'text/csv; charset=utf-8' });
    api.stub('GET', `/v1/imports/zendesk/runs/${RUN}/report?format=json`, { status: 200, body: { tickets: [{ zendeskId: '42' }] } });

    const csv = await send(jar, `/api/imports/zendesk/runs/${RUN}/report?format=csv`);
    expect(csv.headers.get('content-type')).toBe('text/csv; charset=utf-8');
    expect(csv.headers.get('content-disposition')).toBe(`attachment; filename="zendesk-import-${RUN}.csv"`);
    expect(csv.headers.get('cache-control')).toBe('no-store');
    expect(csv.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await csv.text()).toBe('zendeskId,number,outcome\n42,ACM-1,imported\n');

    const json = await send(jar, `/api/imports/zendesk/runs/${RUN}/report?format=json`);
    expect(json.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(json.headers.get('content-disposition')).toBe(`attachment; filename="zendesk-import-${RUN}.json"`);
    // P5 review: streamed through as the API wrote it (the SDK's raw response), never parsed and written again in memory.
    expect(await json.text()).toBe(JSON.stringify({ tickets: [{ zendeskId: '42' }] }));
    expect((await send(jar, `/api/imports/zendesk/runs/${RUN}/report?format=xlsx`)).status).toBe(422);
  });

  it('forwards the refusal of a report as the API answers it', async () => {
    api.stub('GET', `/v1/imports/zendesk/runs/${RUN}/report?format=json`, { status: 404, code: 'ZENDESK_IMPORT_RUN_NOT_FOUND' });

    const refused = await send(jar, `/api/imports/zendesk/runs/${RUN}/report?format=json`);

    expect(refused.status).toBe(404);
    expect(await refused.json()).toMatchObject({ data: { code: 'ZENDESK_IMPORT_RUN_NOT_FOUND' } });
  });

  it('finishes the migration through the API and forwards a run still active', async () => {
    api.stub('POST', '/v1/imports/zendesk/finish', { status: 204 });
    const finished = await mutate(jar, 'POST', '/api/imports/zendesk/finish');
    expect(finished.status).toBe(204);

    api.stub('POST', '/v1/imports/zendesk/finish', { status: 409, code: 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE' });
    const busy = await mutate(jar, 'POST', '/api/imports/zendesk/finish');
    expect(busy.status).toBe(409);
  });

  it('forwards the refusal of an agent who does not administer the organization', async () => {
    api.stub('GET', '/v1/imports/zendesk/runs/current', { status: 403, code: 'INSUFFICIENT_ROLE' });

    const response = await send(jar, '/api/imports/zendesk/runs/current');

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ data: { code: 'INSUFFICIENT_ROLE' } });
  });

  it('refuses a change without the origin of the panel', async () => {
    const response = await send(jar, '/api/imports/zendesk/finish', { method: 'POST', headers: { origin: 'https://evil.test', 'x-tasuke-csrf': '1' } });
    expect(response.status).toBe(403);
    expect(panelOrigin()).not.toBe('https://evil.test');
    expect(api.calls).toHaveLength(0);
  });
});
