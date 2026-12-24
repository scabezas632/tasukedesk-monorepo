import type { Model } from 'mongoose';
import type { AgentListCriteria } from '../../../application/ports/agent.reader.js';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { identityEventSchemas } from '@tasuke/contracts';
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
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Agent } from '../../../domain/agent.js';
import { AGENT_LIST_PROJECTION, AGENT_LIST_SORT, agentListFilter, MongoAgentReader } from '../mongo-agent.reader.js';
import { MongoAgentRepository } from '../mongo-agent.repository.js';
import { AgentSchema, tenantAdminGuardModel } from '../agent.schema.js';
import type { AgentDoc } from '../agent.schema.js';
import { agentReaderContract, PRODUCT_A, PRODUCT_B } from './agent.reader.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoAgentReader', () => {
  let db: TestDatabase;
  let agents: Model<AgentDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoAgentRepository;
  let reader: MongoAgentReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    agents = db.connection.model<AgentDoc>('Agent', AgentSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([agents.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(identityEventSchemas)) schemas.register(type, schema);
    repository = new MongoAgentRepository(scoped(agents), scoped(tenantAdminGuardModel(agents.db)), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)), (await testDirectory(db)).directory);
    reader = new MongoAgentReader(scoped(agents));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([agents.deleteMany({}), outbox.deleteMany({})]);
  };

  agentReaderContract(() => Promise.resolve({ reader, repository, reset }));

  it('loads, saves and lists an agent stored before Dojo existed, as one without a role in it (ADR-0170 §9)', async () => {
    await reset();
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
    const agent = expectOk(Agent.register({ displayName: 'Ada' }, ctx));
    expectOk(agent.linkIdentity({ provider: 'google', subject: 'ada' }, ctx));
    expectOk(await repository.save(agent));
    await agents.collection.updateMany({}, { $unset: { knowledgeMemberships: '' } });

    expect((await reader.page({ limit: 5 })).map((row) => row.knowledgeMemberships)).toEqual([[]]);
    expect((await repository.findActive('google', 'ada')).unwrap()).toMatchObject({ agentId: agent.id, knowledgeMemberships: [] }); // the sign-in
    const stored = (await repository.findById(agent.id)).unwrap();
    expect(stored.toSnapshot().knowledgeMemberships).toEqual([]);
    expectOk(stored.grantKnowledgeRole(PRODUCT_A, 'AUTHOR', ctx));
    expectOk(await repository.save(stored));
    expect((await reader.page({ limit: 5 })).map((row) => row.knowledgeMemberships)).toEqual([[{ productId: PRODUCT_A, role: 'AUTHOR' }]]);
  });

  describe('what it asks the store', () => {
    it('does not read the e-mail nor the subject at a provider: the projection leaves them out', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const agent = expectOk(Agent.register({ displayName: 'Ada', email: 'ada.canary@example.test' }, ctx));
      expectOk(agent.linkIdentity({ provider: 'google', subject: 'subject-canary' }, ctx));
      expectOk(await repository.save(agent));
      const asked = vi.spyOn(agents.collection, 'find');
      await reader.page({ limit: 5 });
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: AGENT_LIST_PROJECTION, sort: AGENT_LIST_SORT });
      const raw = JSON.stringify(await agents.collection.find({}, { projection: AGENT_LIST_PROJECTION }).toArray());
      expect(raw).not.toMatch(/ada\.canary|subject-canary/);
      expect(raw).toContain('google');
    });

    it('answers no query at all when a filter is not an id (the BSON conversion would throw)', () => {
      expect(agentListFilter({ limit: 5 })).toEqual({});
      expect(agentListFilter({ limit: 5, productId: 'ada' })).toBeUndefined();
      expect(agentListFilter({ limit: 5, after: 'x' })).toBeUndefined();
      expect(agentListFilter({ limit: 5, productId: PRODUCT_A, application: 'KNOWLEDGE' })).toEqual({
        $or: [{ 'knowledgeMemberships.productId': toBinary(PRODUCT_A) }, { memberships: { $elemMatch: { productId: toBinary(PRODUCT_A), role: 'PRODUCT_ADMIN' } } }],
      });
      expect(agentListFilter({ limit: 5, productId: PRODUCT_A, after: '00000000-0000-7000-8000-000000000100' })).toEqual({
        'memberships.productId': toBinary(PRODUCT_A),
        _id: { $lt: toBinary('00000000-0000-7000-8000-000000000100') },
      });
    });
  });

  // The list is a read of the newest agents, optionally of one product: every query shape has an index that ends in the order of the page, so the planner reads
  // in order and stops at the limit instead of sorting what it found. On data: on an empty collection every candidate costs the same and the pick says nothing.
  describe('indexes: the queries of the list are answered by an index, in order', () => {
    const seedMany = async (): Promise<void> => {
      await reset();
      const ids = new FakeIdGenerator();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      for (let i = 0; i < 60; i += 1) {
        const agent = expectOk(Agent.register({ displayName: `Agent ${i}` }, ctx));
        if (i % 12 === 0) expectOk(agent.grantProductRole(PRODUCT_A, 'AGENT', ctx)); // a few agents hold a role in A, among many that hold none
        if (i % 5 === 0) expectOk(agent.grantProductRole(PRODUCT_B, 'AGENT', ctx));
        if (i % 10 === 0) expectOk(agent.grantKnowledgeRole(PRODUCT_A, 'AUTHOR', ctx));
        if (i === 7) expectOk(agent.grantProductRole(PRODUCT_A, 'PRODUCT_ADMIN', ctx));
        expectOk(await repository.save(agent));
      }
    };
    const plan = async (criteria: AgentListCriteria): Promise<{ text: string; examined: number; returned: number }> => {
      const filter = agentListFilter(criteria);
      expect(filter).toBeDefined();
      // What the chokepoint sends: the filter of the page within the tenant.
      const explained = (await agents.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: AGENT_LIST_PROJECTION, sort: AGENT_LIST_SORT, limit: criteria.limit }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      return { text: JSON.stringify(explained.queryPlanner.winningPlan), examined: explained.executionStats.totalDocsExamined, returned: explained.executionStats.nReturned };
    };

    it.each<[string, AgentListCriteria]>([
      ['the whole list', { limit: 26 }],
      ['the second page of the whole list', { limit: 26, after: '00000000-0000-7000-8000-000000000040' }],
      ['one product', { productId: PRODUCT_A, limit: 26 }],
      ['one product in Dojo', { productId: PRODUCT_A, application: 'KNOWLEDGE', limit: 26 }],
      ['the second page of one product in Dojo', { productId: PRODUCT_A, application: 'KNOWLEDGE', limit: 26, after: '00000000-0000-7000-8000-000000000040' }],
      ['the second page of one product', { productId: PRODUCT_A, limit: 26, after: '00000000-0000-7000-8000-000000000040' }],
    ])('%s: an index scan, no collection scan and no sort stage', async (_, criteria) => {
      await seedMany();
      const { text } = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
    });

    it('reads only the agents of the product for a product page: the index starts from the role', async () => {
      await seedMany();
      const { text, examined, returned } = await plan({ productId: PRODUCT_A, limit: 26 });
      expect(text).toContain('tenantId_1_memberships.productId_1__id_-1');
      expect([examined, returned]).toEqual([6, 6]); // 6 of the 60 hold a role in A
    });

    it('reads only the agents with a role in the product for the people of Dojo, by the index of each kind of role', async () => {
      await seedMany();
      const { text, examined, returned } = await plan({ productId: PRODUCT_A, application: 'KNOWLEDGE', limit: 26 });
      expect(text).toContain('tenantId_1_knowledgeMemberships.productId_1__id_-1');
      expect(text).toContain('tenantId_1_memberships.productId_1__id_-1');
      expect(returned).toBe(7); // 6 authors and the product administrator
      expect(examined).toBeLessThan(20); // of 60: only the roles in the product, one index entry of each kind
    });

    it('has the indexes that serve the pages of a tenant, starting with the tenant and ending in the order of the list', async () => {
      const keys = (await agents.collection.indexes()).map((i) => JSON.stringify(i.key));
      expect(keys).toContain(JSON.stringify({ tenantId: 1, _id: -1 }));
      expect(keys).toContain(JSON.stringify({ tenantId: 1, 'memberships.productId': 1, _id: -1 }));
    });
  });
});
