import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { problemDetailsSchema, zendeskCatalogSchema, zendeskConnectionSchema, zendeskConnectionStatusSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { DOMAIN_CONTEXT_FACTORY } from '../src/shared/shared.tokens.js';
import type { DomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { ZendeskImportSetup } from '../src/ticketing/domain/zendesk-import-setup.js';
import type { ZendeskImportSetupRepository } from '../src/ticketing/domain/zendesk-import-setup.repository.js';
import { ZENDESK_IMPORT_SETUP_REPOSITORY, ZENDESK_RUN_CONNECTIONS } from '../src/ticketing/ticketing.tokens.js';
import type { ZendeskRunConnections } from '../src/ticketing/infrastructure/import/zendesk-run-connections.js';
import { FakeZendesk, at, json } from '../src/ticketing/infrastructure/import/zendesk/__tests__/fake-zendesk.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const secretSealing = { keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const TOKEN = 'zd-e2e-secret-token';
const body = { subdomain: 'acme', email: 'admin@acme.example', apiToken: TOKEN, requestsPerMinute: 300 };

/** ADR-0079 §1-3 through the real app: the organization administrator connects Zendesk (sealed token), reads its catalog and disconnects it. */
describe('the Zendesk connection: /v1/imports/zendesk', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let zendesk: FakeZendesk;
  let admin: Headers;
  let agent: Headers;

  beforeAll(async () => {
    zendesk = new FakeZendesk();
    app = await createTestApp({ agentAuth, secretSealing, zendeskFetch: (input, init) => zendesk.fetch(input, init) });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;

  beforeEach(async () => {
    zendesk = new FakeZendesk();
    await Promise.all(['agents', 'zendesk_import_connections', 'zendesk_import_setups', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    const adminId = await anAgent('Admin');
    await connection().collection('agents').updateOne({ displayName: 'Admin' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    agent = await tokenOf(await anAgent('Agent'));
  });

  it('connects with credentials Zendesk answers for an administrator, keeps the token sealed and never answers it', async () => {
    zendesk.on(at('/api/v2/users/me.json', {}, 'acme.zendesk.com'), json({ user: { id: 1, role: 'admin' } }));

    expect(zendeskConnectionStatusSchema.parse((await http.get('/v1/imports/zendesk/connection').set(admin).expect(200)).body)).toEqual({ connection: null });
    const res = await http.put('/v1/imports/zendesk/connection').set(admin).send(body).expect(200);

    expect(zendeskConnectionSchema.parse(res.body)).toMatchObject({ subdomain: 'acme', email: 'admin@acme.example', requestsPerMinute: 300, lastTest: { outcome: 'OK' } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    const [stored] = await connection().collection('zendesk_import_connections').find().toArray();
    expect(JSON.stringify(stored)).not.toContain(TOKEN);
    expect(typeof stored?.['token']).toBe('string');
    const events = await connection().collection('outbox').find({ type: 'ticketing.zendesk-import-connected' }).toArray();
    expect(events.map((event) => event['payload'] as unknown)).toEqual([{ connectionId: expect.any(String) as unknown, subdomain: 'acme' }]);
    expect(JSON.stringify(events)).not.toContain(TOKEN);

    const status = zendeskConnectionStatusSchema.parse((await http.get('/v1/imports/zendesk/connection').set(admin).expect(200)).body);
    expect(status.connection?.subdomain).toBe('acme');
  });

  it('gives an API-driven run the unsealed connection of the organization with the mapping of its setup', async () => {
    zendesk.on(at('/api/v2/users/me.json'), json({ user: { id: 1, role: 'admin' } }));
    await http.put('/v1/imports/zendesk/connection').set(admin).send(body).expect(200);
    const brands = { '3601': { productId: '0192f0a0-0000-7000-8000-000000000001', mailboxAddress: 'support@acme.example' } };
    await inTenant(TEST_TENANT_ID, async () => {
      const ctx = app.get<DomainContextFactory>(DOMAIN_CONTEXT_FACTORY).create({ actor: root });
      expectOk(await app.get<ZendeskImportSetupRepository>(ZENDESK_IMPORT_SETUP_REPOSITORY).save(expectOk(ZendeskImportSetup.define({ brands, groups: {}, customStatuses: {}, priorities: {} }, 'EDITOR', ctx))));
    });

    const found = await inTenant(TEST_TENANT_ID, () => app.get<ZendeskRunConnections>(ZENDESK_RUN_CONNECTIONS).connectionFor(TEST_TENANT_ID));

    expect(found.unwrap().connection).toEqual({ subdomain: 'acme', email: 'admin@acme.example', apiToken: TOKEN, requestsPerMinute: 300 });
    expect(found.unwrap().mapping.brands.get(3601)).toEqual(brands['3601']);
  });

  it('refuses a token of a user who is not a Zendesk administrator with a field and a reason, and keeps nothing', async () => {
    zendesk.on(at('/api/v2/users/me.json'), json({ user: { id: 2, role: 'agent' } }));

    const res = await http.put('/v1/imports/zendesk/connection').set(admin).send(body).expect(422);

    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({ code: 'ZENDESK_CONNECTION_REFUSED', field: 'apiToken', reason: 'NOT_ADMIN' });
    expect(JSON.stringify(res.body)).not.toContain(TOKEN);
    expect(await connection().collection('zendesk_import_connections').countDocuments()).toBe(0);
  });

  it('answers an answer Zendesk was not expected to give as a 502 of its own, naming no field, and keeps nothing', async () => {
    zendesk.on(at('/api/v2/users/me.json'), json({ users: [] }));

    const res = await http.put('/v1/imports/zendesk/connection').set(admin).send(body).expect(502);

    const problem = problemDetailsSchema.parse(res.body);
    expect(problem).toMatchObject({ code: 'ZENDESK_UNEXPECTED_RESPONSE' });
    expect(problem).not.toHaveProperty('field');
    expect(await connection().collection('zendesk_import_connections').countDocuments()).toBe(0);
  });

  it('tests the stored credentials again, reads the catalog and disconnects', async () => {
    zendesk
      .on(at('/api/v2/users/me.json'), json({ user: { id: 1, role: 'admin' } }), json({}, 401))
      .on(at('/api/v2/brands.json'), json({ brands: [{ id: 3601, name: 'Acme', active: true }], meta: { has_more: false }, links: { next: null } }))
      .on(at('/api/v2/groups.json'), json({ groups: [{ id: 3701, name: 'Tier 1', deleted: false }], next_page: null }))
      .on(at('/api/v2/custom_statuses.json'), json({ custom_statuses: [{ id: 3801, agent_label: 'Waiting', active: true, status_category: 'hold' }] }));
    await http.put('/v1/imports/zendesk/connection').set(admin).send(body).expect(200);

    const catalog = zendeskCatalogSchema.parse((await http.get('/v1/imports/zendesk/catalog').set(admin).expect(200)).body);
    expect(catalog).toEqual({ brands: [{ id: '3601', name: 'Acme', active: true }], groups: [{ id: '3701', name: 'Tier 1', active: true }], customStatuses: [{ id: '3801', name: 'Waiting', active: true, category: 'hold' }] });
    expect(zendesk.requests.every((seen) => seen.headers.get('authorization') === `Basic ${Buffer.from(`admin@acme.example/token:${TOKEN}`).toString('base64')}`)).toBe(true);

    const tested = zendeskConnectionSchema.parse((await http.post('/v1/imports/zendesk/connection/test').set(admin).expect(200)).body);
    expect(tested.lastTest?.outcome).toBe('UNAUTHORIZED');

    await http.delete('/v1/imports/zendesk/connection').set(admin).expect(204);
    expect(zendeskConnectionStatusSchema.parse((await http.get('/v1/imports/zendesk/connection').set(admin).expect(200)).body)).toEqual({ connection: null });
    const [stored] = await connection().collection('zendesk_import_connections').find().toArray();
    expect(stored?.['token']).toBeNull();
    expect(await connection().collection('outbox').countDocuments({ type: 'ticketing.zendesk-import-disconnected' })).toBe(1);
    expect(problemDetailsSchema.parse((await http.get('/v1/imports/zendesk/catalog').set(admin).expect(409)).body).code).toBe('ZENDESK_NOT_CONNECTED');
  });

  it.each([
    ['get', '/v1/imports/zendesk/connection'],
    ['put', '/v1/imports/zendesk/connection'],
    ['delete', '/v1/imports/zendesk/connection'],
    ['post', '/v1/imports/zendesk/connection/test'],
    ['get', '/v1/imports/zendesk/catalog'],
  ] as const)('answers 403 to an agent who is not the organization administrator: %s %s', async (method, path) => {
    const res = await http[method](path).set(agent).send(method === 'put' ? body : undefined).expect(403);

    expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    expect(zendesk.requests).toEqual([]);
  });

  it('answers 401 without a token', async () => {
    await http.get('/v1/imports/zendesk/connection').expect(401);
  });
});
