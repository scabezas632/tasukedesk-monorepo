import { generateKeyPairSync } from 'node:crypto';
import { mcpClientsSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { TenancyMode } from '../src/shared/infrastructure/tenancy/tenancy.config.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** ADR-0103 §6 through the real app: the organization's MCP clients, none by default, changed by its administrator only, in its own subdocument. */
describe('the MCP clients of the organization: /v1/mcp-clients', () => {
  let app: TestApp;
  let http: ReturnType<typeof request>;
  let admin: Headers;
  let productAdmin: Headers;
  let member: Headers;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth });
    http = request(app.app.getHttpServer());
  });
  afterAll(async () => {
    await app.close();
  });

  const connection = (): Connection => app.get<Connection>(MONGO_CONNECTION);
  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const anAgent = async (displayName: string): Promise<string> => expectOk(await app.get(RegisterAgent).execute({ actor: root, displayName })).agentId;

  beforeEach(async () => {
    await Promise.all(['agents', 'products', 'teams', 'integration_settings', 'outbox'].map((name) => connection().collection(name).deleteMany({})));
    const adminId = await anAgent('Installer');
    await connection().collection('agents').updateOne({ displayName: 'Installer' }, { $set: { tenantAdmin: true } });
    admin = await tokenOf(adminId);
    const { productId } = expectOk(await app.get(CreateProduct).execute({ actor: root, name: 'Billing', prefix: 'BIL', ownerMembership: false, timeZone: 'America/Santiago' }));
    const productAdminId = await anAgent('Product admin');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: productAdminId, productId, role: 'PRODUCT_ADMIN' }));
    productAdmin = await tokenOf(productAdminId);
    const memberId = await anAgent('Member');
    expectOk(await app.get(GrantProductRole).execute({ actor: root, agentId: memberId, productId, role: 'AGENT' }));
    member = await tokenOf(memberId);
  });

  it('enables no client while the organization never set it, and is never cached', async () => {
    const res = await http.get('/v1/mcp-clients').set(admin).expect(200);

    expect(mcpClientsSchema.parse(res.body)).toEqual({ clients: [], updatedAt: null });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('is changed by the organization administrator in a subdocument of its own, and the change goes to the outbox with the list only', async () => {
    await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);
    const before = await connection().collection('integration_settings').findOne({});

    const res = await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);

    expect(mcpClientsSchema.parse(res.body).clients).toEqual([{ client: 'slackbot' }]);
    expect(mcpClientsSchema.parse((await http.get('/v1/mcp-clients').set(productAdmin).expect(200)).body).clients).toEqual([{ client: 'slackbot' }]);
    const after = await connection().collection('integration_settings').findOne({});
    expect(after?.['contentInIntegrations']).toBe(true);
    expect(after?.['updatedAt']).toEqual(before?.['updatedAt']);
    expect(after?.['updatedBy']).toEqual(before?.['updatedBy']);
    expect(after?.['mcpClients']).toMatchObject({ value: [{ client: 'slackbot' }] });
    const events = await connection().collection('outbox').find({ type: 'installation.mcp-clients-configured' }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ clients: [{ client: 'slackbot' }] });

    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.mcp-clients-configured' })).toBe(1);
  });

  it('leaves the list as it was when the message content changes', async () => {
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);
    const before = (await connection().collection('integration_settings').findOne({}))?.['mcpClients'] as unknown;

    await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);

    expect((await connection().collection('integration_settings').findOne({}))?.['mcpClients']).toEqual(before);
    expect((await http.get('/v1/installation/integration-content').set(admin).expect(200)).body).toMatchObject({ contentInIntegrations: true });
  });

  it('reads the message content as off in a document that holds only the list', async () => {
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [] }).expect(200);
    await http.put('/v1/mcp-clients').set(admin).send({ clients: [{ client: 'slackbot' }] }).expect(200);

    expect((await http.get('/v1/installation/integration-content').set(admin).expect(200)).body).toEqual({ contentInIntegrations: false, updatedAt: null });
  });

  it('is read by a product administrator, who cannot change it', async () => {
    const res = await http.put('/v1/mcp-clients').set(productAdmin).send({ clients: [{ client: 'slackbot' }] }).expect(403);

    expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
  });

  it('is neither read nor changed by an agent without administration, nor by nobody', async () => {
    await http.get('/v1/mcp-clients').set(member).expect(403);
    await http.put('/v1/mcp-clients').set(member).send({ clients: [{ client: 'slackbot' }] }).expect(403);
    await http.get('/v1/mcp-clients').expect(401);
  });

  it.each([
    ['an unknown client', { clients: [{ client: 'claude' }] }],
    ['a client as a bare name', { clients: ['slackbot'] }],
    ['the same client twice', { clients: [{ client: 'slackbot' }, { client: 'slackbot' }] }],
    ['anything else', { clients: [], enabled: true }],
  ])('refuses %s', async (_, body) => {
    const res = await http.put('/v1/mcp-clients').set(admin).send(body).expect(422);

    expect(problemDetailsSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
  });
});

/** ADR-0103 §6, §9: Claude works without Slack and in the hosted version, so the setting is the organization's in both install modes, unlike «Instalación». */
describe('the MCP clients in the hosted version', () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp({ agentAuth, tenancy: { mode: TenancyMode.HOSTED, panelBaseUrl: 'https://desk.example.com' } });
  });
  afterAll(async () => {
    await app.close();
  });

  it('exists: it asks for an agent (401) where the installation pages answer 404', async () => {
    const http = request(app.app.getHttpServer());

    expect(problemDetailsSchema.parse((await http.get('/v1/mcp-clients').expect(401)).body).status).toBe(401);
    await http.get('/v1/installation/integration-content').expect(404);
  });
});
