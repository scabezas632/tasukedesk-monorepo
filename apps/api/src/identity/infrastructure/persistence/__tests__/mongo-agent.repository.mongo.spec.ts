import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Agent } from '../../../domain/agent.js';
import { AgentSchema, PlatformAdminGuardSchema } from '../agent.schema.js';
import type { AgentDoc, PlatformAdminGuardDoc } from '../agent.schema.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { agentRepositoryContract } from './agent.repository.contract.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

describe('MongoAgentRepository', () => {
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoAgentRepository(scoped(agents), scoped(agents.db.model<PlatformAdminGuardDoc>('PlatformAdminGuard', PlatformAdminGuardSchema)), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  agentRepositoryContract(() =>
    Promise.resolve({
      repository,
      query: repository,
      reset: async () => {
        await Promise.all([agents.deleteMany({}), outbox.deleteMany({})]);
      },
    }),
  );

  it('writes the events with the aggregate, validated against the identity contracts, and no personal data', async () => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const agent = expectOk(Agent.register({ displayName: 'Ada Lovelace', email: 'ada@example.test' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-123' }, ctx));
    expectOk(await repository.save(agent));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => r.type).sort()).toEqual(['identity.agent-registered', 'identity.identity-linked']);
    expect(JSON.stringify(rows)).not.toMatch(/ada|example|subject-123/i);
    expect(agent.peekEvents()).toEqual([]);
  });

  it('has the partial unique identity index, unique per tenant (ADR-0030)', async () => {
    const index = (await agents.collection.indexes()).find((i) => i.unique === true && 'identities.provider' in i.key);
    expect(index?.partialFilterExpression).toEqual({ 'identities.provider': { $exists: true } });
    expect(Object.keys(index?.key ?? {})).toEqual(['tenantId', 'identities.provider', 'identities.subject']);
  });
});
