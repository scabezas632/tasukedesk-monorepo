import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AgentIdentityProvider } from '../../../domain/agent-identity-provider.js';
import { NO_JIT } from '../../../domain/oidc-settings.js';
import type { SealedSecret } from '../../../../shared/kernel/sealed-secret.js';
import { AgentIdentityProviderSchema } from '../agent-identity-provider.schema.js';
import type { AgentIdentityProviderDoc } from '../agent-identity-provider.schema.js';
import { MongoAgentIdentityProviderRepository } from '../mongo-agent-identity-provider.repository.js';
import { agentIdentityProviderRepositoryContract } from './agent-identity-provider.repository.contract.js';

describe('MongoAgentIdentityProviderRepository', () => {
  let db: TestDatabase;
  let providers: Model<AgentIdentityProviderDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentIdentityProviderRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    providers = db.connection.model<AgentIdentityProviderDoc>('AgentIdentityProvider', AgentIdentityProviderSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([providers.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoAgentIdentityProviderRepository(scoped(providers), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const clear = async (): Promise<void> => {
    await Promise.all([providers.deleteMany({}), outbox.deleteMany({})]);
  };

  agentIdentityProviderRepositoryContract(() => Promise.resolve({ repository, reset: clear }));

  it('writes the event with the aggregate, validated against the identity contracts, without any url', async () => {
    await clear();
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const provider = expectOk(AgentIdentityProvider.create({ slug: 'acme-sso', displayName: 'Acme', issuer: 'https://login.acme.example.com', jwksUri: 'https://keys.acme.example.com/jwks', ssoUrl: 'https://sso.acme.example.com/go' }, ctx));
    expectOk(await repository.save(provider));
    const rows = await outbox.find().lean();
    expect(rows.map((row) => row.type)).toEqual(['identity.identity-provider-created']);
    expect(JSON.stringify(rows)).not.toMatch(/example\.com/);
  });

  // F44: a stored document the writer could never have made is a fault, never read with made-up values. An OIDC kind without its settings must not become a bridge
  // with default token rules (that would let it into the token exchange): reading it fails, loudly, without echoing what it holds.
  it.each<[string, Record<string, unknown>]>([
    ['an OIDC kind without its OIDC settings', { oidc: null }],
    ['a kind the model does not have', { kind: 'SAML' }],
  ])('refuses to read %s, whichever way it is looked up', async (_, corruption) => {
    await clear();
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-entra', displayName: 'Acme', issuer: 'https://login.acme.example.com', clientId: 'tasuke', credentials: { method: 'client_secret_basic', secret: 'v1.k.sealed' as SealedSecret },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
      endpoints: { authorizationEndpoint: 'https://login.acme.example.com/a', tokenEndpoint: 'https://login.acme.example.com/t', jwksUri: 'https://login.acme.example.com/k' },
    }, ctx));
    expectOk(await repository.save(provider));
    await providers.collection.updateOne({ slug: 'acme-entra' }, { $set: corruption }, { bypassDocumentValidation: true });
    for (const read of [() => repository.findBySlug('acme-entra'), () => repository.findById(provider.id), () => repository.list(), () => repository.findEnabled()]) {
      await expect(read()).rejects.toThrow(/stored identity provider/);
    }
  });

  // F76: when a client key starts signing is stored on every key as it is published (F71). A key without it is a document the writer could never have made: it is
  // never given a derived start (that would pick another signing key), the read fails.
  it.each<[string, Record<string, unknown>]>([
    ['without it', { $unset: { 'oidc.clientKeys.0.signsFrom': '' } }],
    ['with it null', { $set: { 'oidc.clientKeys.0.signsFrom': null } }],
  ])('refuses to read a client key %s, whichever way it is looked up', async (_, corruption) => {
    await clear();
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const key = { kid: 'key-1', publicJwk: { kty: 'RSA', n: 'n', e: 'AQAB', kid: 'key-1', alg: 'RS256', use: 'sig' }, privateKey: 'v1.k.sealed' as SealedSecret, createdAt: ctx.now };
    const provider = expectOk(AgentIdentityProvider.createOidc({
      kind: 'OIDC', slug: 'acme-okta', displayName: 'Acme', issuer: 'https://login.acme.example.com', clientId: 'tasuke', credentials: { method: 'private_key_jwt', keys: [key] },
      redirectUris: ['https://acme.desk.example.com/cb'], allowedDomains: [], jit: NO_JIT,
      endpoints: { authorizationEndpoint: 'https://login.acme.example.com/a', tokenEndpoint: 'https://login.acme.example.com/t', jwksUri: 'https://login.acme.example.com/k' },
    }, ctx));
    expectOk(await repository.save(provider));
    await providers.collection.updateOne({ slug: 'acme-okta' }, corruption, { bypassDocumentValidation: true });
    for (const read of [() => repository.findBySlug('acme-okta'), () => repository.findById(provider.id), () => repository.list(), () => repository.findEnabled()]) {
      await expect(read()).rejects.toThrow(/stored identity provider acme-okta is corrupt: a client key without when it signs from/);
    }
  });

  it('has its unique indexes lead with the tenant: the slug for ever, the issuer while the provider holds it (not deleted, not retired by the environment)', async () => {
    const unique = (await providers.collection.indexes()).filter((index) => index.unique === true);
    expect(unique.map((index) => [index.key, index.partialFilterExpression ?? null])).toEqual([
      [{ tenantId: 1, slug: 1 }, null],
      [{ tenantId: 1, issuer: 1 }, { holdsIssuer: true }],
    ]);
  });
});
