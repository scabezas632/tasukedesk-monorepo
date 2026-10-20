import { generateKeyPairSync } from 'node:crypto';
import { integrationContentSchema, problemDetailsSchema } from '@tasuke/contracts';
import type { Connection } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { IntegrationContentSwitch } from '../src/installation/application/integration-content.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';
import { inTenant, TEST_TENANT_ID } from './support/tenant.js';

type Headers = Record<string, string>;
const tasukePem = generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().trim();
const agentAuth = { providers: [], tokenKey: { privateKeyPem: tasukePem, keyId: 'tasuke-agent-test' } };
const root = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;

/** ADR-0070 through the real app: «Mostrar el contenido de los mensajes en las integraciones», off by default, changed by the organization administrator only. */
describe('the message content in integrations: /v1/installation/integration-content', () => {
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

  it('is off while the organization never set it, and never cached', async () => {
    const res = await http.get('/v1/installation/integration-content').set(admin).expect(200);

    expect(integrationContentSchema.parse(res.body)).toEqual({ contentInIntegrations: false, updatedAt: null });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(await inTenant(TEST_TENANT_ID, () => app.get(IntegrationContentSwitch).isOn())).toBe(false);
  });

  it('is turned on by the organization administrator, in its own collection, and the change goes to the outbox with the value only', async () => {
    const res = await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);

    expect(integrationContentSchema.parse(res.body).contentInIntegrations).toBe(true);
    expect(await inTenant(TEST_TENANT_ID, () => app.get(IntegrationContentSwitch).isOn())).toBe(true);
    expect(await connection().collection('integration_settings').countDocuments()).toBe(1);
    const events = await connection().collection('outbox').find({ type: 'installation.integration-content-configured' }).toArray();
    expect(events).toHaveLength(1);
    expect(events[0]?.payload).toEqual({ enabled: true });

    await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: true }).expect(200);
    expect(await connection().collection('outbox').countDocuments({ type: 'installation.integration-content-configured' })).toBe(1);
  });

  it('is read by a product administrator, who cannot change it', async () => {
    await http.get('/v1/installation/integration-content').set(productAdmin).expect(200);

    const res = await http.put('/v1/installation/integration-content').set(productAdmin).send({ contentInIntegrations: true }).expect(403);
    expect(problemDetailsSchema.parse(res.body).code).toBe('INSUFFICIENT_ROLE');
    expect(await connection().collection('integration_settings').countDocuments()).toBe(0);
  });

  it('is neither read nor changed by an agent without administration', async () => {
    await http.get('/v1/installation/integration-content').set(member).expect(403);
    await http.put('/v1/installation/integration-content').set(member).send({ contentInIntegrations: true }).expect(403);
  });

  it('takes a flag only', async () => {
    const res = await http.put('/v1/installation/integration-content').set(admin).send({ contentInIntegrations: 'yes' }).expect(422);

    expect(problemDetailsSchema.parse(res.body).code).toBe('VALIDATION_FAILED');
  });
});
