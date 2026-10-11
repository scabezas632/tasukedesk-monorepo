import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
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
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CreateIdentityProvider } from '../../../application/create-identity-provider.js';
import { IdentityProviderAdministrationPolicy } from '../../../application/identity-provider-administration.policy.js';
import { AgentIdentityProvider } from '../../../domain/agent-identity-provider.js';
import { MAX_PROVIDERS_PER_TENANT } from '../../../domain/agent-identity-provider.repository.js';
import type { AgentIdentityProviderRepository } from '../../../domain/agent-identity-provider.repository.js';
import { IdentityProviderLimitReachedError } from '../../../domain/identity-provider.errors.js';
import { AgentIdentityProviderSchema } from '../agent-identity-provider.schema.js';
import type { AgentIdentityProviderDoc } from '../agent-identity-provider.schema.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { MongoAgentIdentityProviderRepository } from '../mongo-agent-identity-provider.repository.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { FakeClientKeyFactory } from '../../../../../test/fakes/fake-client-key-factory.js';
import { FakeProviderDiscovery } from '../../../../../test/fakes/fake-provider-discovery.js';
import { FakeSecretSealer } from '../../../../../test/fakes/fake-secret-sealer.js';

/**
 * Waits for `parties` callers, or `ms`, whichever comes first, once. Two creations that both count before either writes meet here; when a lock already serializes them,
 * the first one stops waiting for a second that cannot arrive yet and carries on.
 */
function meetOrProceed(parties: number, ms: number): () => Promise<void> {
  let arrived = 0;
  let release: () => void = () => undefined;
  const met = new Promise<void>((resolve) => {
    release = resolve;
  });
  return async () => {
    arrived += 1;
    if (arrived >= parties) release();
    await Promise.race([met, new Promise((resolve) => setTimeout(resolve, ms))]);
  };
}

const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] };

/** ADR-0046 §11: the cap of providers per organization holds under concurrency, on real transactions (snapshot isolation alone lets two counts pass together). */
describe('the provider cap of an organization under concurrency', () => {
  let db: TestDatabase;
  let providers: Model<AgentIdentityProviderDoc>;
  let outbox: Model<OutboxDoc>;
  let providerRepository: MongoAgentIdentityProviderRepository;
  let agentRepository: MongoAgentRepository;
  let unitOfWork: MongoTransactionRunner;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  beforeAll(async () => {
    db = await openTestDatabase();
    providers = db.connection.model<AgentIdentityProviderDoc>('AgentIdentityProvider', AgentIdentityProviderSchema);
    const agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([providers.init(), agents.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas));
    providerRepository = new MongoAgentIdentityProviderRepository(scoped(providers), writer);
    agentRepository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), writer, (await testDirectory(db)).directory);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([providers.deleteMany({}), outbox.deleteMany({}), db.connection.collection('platform_admin_guard').deleteMany({})]);
  });

  const body = (n: string) => ({ actor: admin, kind: 'BRIDGE' as const, slug: `sso-${n}`, displayName: `SSO ${n}`, issuer: `https://sso-${n}.example.com`, jwksUri: `https://sso-${n}.example.com/jwks`, ssoUrl: `https://sso-${n}.example.com/go` });

  it('lets exactly one of two concurrent creations take the last place', async () => {
    for (let round = 0; round < 3; round += 1) {
      await Promise.all([providers.deleteMany({}), outbox.deleteMany({})]);
      const ctx = contextOfCurrentTenant(contexts.create({ actor: admin }));
      for (let n = 0; n < MAX_PROVIDERS_PER_TENANT - 1; n += 1) expectOk(await providerRepository.save(expectOk(AgentIdentityProvider.create({ ...body(`${round}-${n}`) }, ctx))));
      const meet = meetOrProceed(2, 300);
      const counting: AgentIdentityProviderRepository = {
        findById: (id) => providerRepository.findById(id),
        findBySlug: (slug) => providerRepository.findBySlug(slug),
        findEnabled: () => providerRepository.findEnabled(),
        findEnabledOf: (tenantId) => providerRepository.findEnabledOf(tenantId),
        findBySlugOf: (tenantId, slug) => providerRepository.findBySlugOf(tenantId, slug),
        save: (provider) => providerRepository.save(provider),
        list: async () => {
          const listed = await providerRepository.list();
          await meet(); // both count before either writes, unless something serializes them
          return listed;
        },
      };
      const create = new CreateIdentityProvider(counting, agentRepository, new IdentityProviderAdministrationPolicy(), unitOfWork, contexts, { sealer: new FakeSecretSealer(), discovery: new FakeProviderDiscovery(), clientKeys: new FakeClientKeyFactory(), clock: new FakeClock(new Date('2026-06-01T12:00:00.000Z')) });
      const results = await Promise.all([create.execute(body(`${round}-a`)), create.execute(body(`${round}-b`))]);
      expect(results.filter((result) => result.isOk())).toHaveLength(1);
      expect(results.find((result) => result.isErr())?.unwrapErr()).toBeInstanceOf(IdentityProviderLimitReachedError);
      expect(await providers.countDocuments({ deleted: false })).toBe(MAX_PROVIDERS_PER_TENANT);
    }
  });
});
