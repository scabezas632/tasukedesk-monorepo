import { InMemoryAgentIdentityProviderRepository } from '../../../../../test/in-memory/in-memory-agent-identity-provider.repository.js';
import { InMemoryAgentInvitationStore } from '../../../../../test/in-memory/in-memory-agent-invitation.store.js';
import { InMemoryEventRecorder } from '../../../../../test/in-memory/in-memory-event-recorder.js';
import { InMemoryPersonalAccessTokenRepository } from '../../../../../test/in-memory/in-memory-personal-access-token.repository.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Agent } from '../../../domain/agent.js';
import type { AgentRepository } from '../../../domain/agent.repository.js';
import { LastTenantAdminError } from '../../../domain/identity.errors.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { AgentAdministrationPolicy } from '../../../application/agent-administration.policy.js';
import { BootstrapTenantAdmin } from '../../../application/bootstrap-tenant-admin.js';
import { InMemoryAgentSessionRepository } from '../../../../../test/in-memory/in-memory-agent-session.repository.js';
import { DeactivateAgent } from '../../../application/deactivate-agent.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';

/**
 * Holds every caller until `parties` have arrived, once. It makes two transactions overlap for certain instead of
 * hoping the scheduler interleaves them; a retry after a write conflict finds it open and passes straight through.
 */
class Rendezvous {
  private arrived = 0;
  private release: () => void = () => undefined;
  private readonly open = new Promise<void>((resolve) => {
    this.release = resolve;
  });
  constructor(private readonly parties: number) {}
  async wait(): Promise<void> {
    this.arrived += 1;
    if (this.arrived >= this.parties) this.release();
    await this.open;
  }
}

/** The real repository, except that the first `parties` callers meet at `point` before it proceeds. */
function meetingAt(repository: MongoAgentRepository, point: 'findById' | 'lockTenantAdministration', parties: number): AgentRepository {
  const rendezvous = new Rendezvous(parties);
  return {
    findById: async (id) => {
      const found = await repository.findById(id);
      if (point === 'findById') await rendezvous.wait(); // both transactions already read: their snapshots overlap
      return found;
    },
    countActiveTenantAdmins: () => repository.countActiveTenantAdmins(),
    signInProvidersOfActiveTenantAdmins: () => repository.signInProvidersOfActiveTenantAdmins(),
    lockTenantAdministration: async () => {
      if (point === 'lockTenantAdministration') await rendezvous.wait(); // both are about to write the sentinel at the same moment
      await repository.lockTenantAdministration();
    },
    save: (agent) => repository.save(agent),
  };
}

const admin = (agentId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId, tenantAdmin: true, memberships: [], teamIds: [] });

/** Real transactions on the in-memory replica set: snapshot isolation alone cannot see write skew across documents. */
describe('platform admin set under concurrency (ADR-0026, ADR-0017)', () => {
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentRepository;
  let unitOfWork: MongoTransactionRunner;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = (): ReturnType<typeof contexts.create> => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

  beforeAll(async () => {
    db = await openTestDatabase();
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    unitOfWork = new MongoTransactionRunner(db.connection);
    repository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)), (await testDirectory(db)).directory);
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([agents.deleteMany({}), outbox.deleteMany({})]);
  });

  const seedAdmin = async (name: string): Promise<string> => {
    const agent = expectOk(Agent.register({ displayName: name, tenantAdmin: true }, system()));
    expectOk(await repository.save(agent));
    return agent.id;
  };
  // Also drops the sentinel, so every round races on its very first (upsert) write too.
  const reset = (): Promise<unknown> => Promise.all([agents.deleteMany({}), db.connection.collection('platform_admin_guard').deleteMany({})]);
  const activeAdmins = (): Promise<number> => agents.countDocuments({ active: true, tenantAdmin: true }).exec();

  it('two concurrent deactivations of two different admins never leave zero admins', async () => {
    for (let round = 0; round < 5; round += 1) {
      const deactivate = new DeactivateAgent(meetingAt(repository, 'findById', 2), new AgentAdministrationPolicy(), unitOfWork, contexts, new InMemoryAgentSessionRepository(), new InMemoryAgentIdentityProviderRepository(), new InMemoryAgentInvitationStore(), new InMemoryEventRecorder(), new InMemoryPersonalAccessTokenRepository()); // a fresh rendezvous per round; sessions are not what this is about
      await reset();
      const [a, b] = [await seedAdmin(`A${round}`), await seedAdmin(`B${round}`)];
      const results = await Promise.all([
        deactivate.execute({ actor: admin('00000000-0000-7000-8000-0000000000c1'), agentId: a }),
        deactivate.execute({ actor: admin('00000000-0000-7000-8000-0000000000c2'), agentId: b }),
      ]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(results.find((r) => r.isErr())?.unwrapErr()).toBeInstanceOf(LastTenantAdminError);
      expect(await activeAdmins()).toBe(1);
    }
  });

  it('two instances bootstrapping at once create exactly one admin', async () => {
    for (let round = 0; round < 5; round += 1) {
      const bootstrap = new BootstrapTenantAdmin(meetingAt(repository, 'lockTenantAdministration', 2), unitOfWork, contexts);
      await reset();
      const outcomes = await Promise.all([
        bootstrap.execute({ tenantId: TEST_TENANT_ID, provider: 'google', subject: `first-${round}`, displayName: 'Root' }),
        bootstrap.execute({ tenantId: TEST_TENANT_ID, provider: 'google', subject: `second-${round}`, displayName: 'Root' }),
      ]);
      expect(outcomes.map((o) => expectOk(o).kind).sort()).toEqual(['ALREADY_PRESENT', 'CREATED']);
      expect(await activeAdmins()).toBe(1);
    }
  });

  it('keeps the last platform admin of each tenant, whatever another tenant holds, each tenant on its own sentinel (ADR-0030)', async () => {
    await reset();
    const mine = await seedAdmin('Mine');
    await inTenant(OTHER_TENANT_ID, () => seedAdmin('Theirs'));
    const deactivate = new DeactivateAgent(repository, new AgentAdministrationPolicy(), unitOfWork, contexts, new InMemoryAgentSessionRepository(), new InMemoryAgentIdentityProviderRepository(), new InMemoryAgentInvitationStore(), new InMemoryEventRecorder(), new InMemoryPersonalAccessTokenRepository());
    const refused = await deactivate.execute({ actor: admin('00000000-0000-7000-8000-0000000000c1'), agentId: mine });
    expect(refused.isErr() && refused.unwrapErr()).toBeInstanceOf(LastTenantAdminError);
    expect(await activeAdmins()).toBe(2);

    await repository.lockTenantAdministration();
    await inTenant(OTHER_TENANT_ID, () => repository.lockTenantAdministration());
    const sentinels = await db.connection.collection('platform_admin_guard').find().toArray();
    expect(sentinels.map((doc) => fromBinary(doc['tenantId'] as Binary)).sort()).toEqual([TEST_TENANT_ID, OTHER_TENANT_ID].sort());
  });
});
