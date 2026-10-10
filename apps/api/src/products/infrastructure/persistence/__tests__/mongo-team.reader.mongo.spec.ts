import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Team } from '../../../domain/team.js';
import { MongoTeamReader, TEAM_LIST_PROJECTION, TEAM_LIST_SORT, teamListFilter } from '../mongo-team.reader.js';
import { MongoTeamRepository } from '../mongo-team.repository.js';
import { TeamSchema } from '../team.schema.js';
import type { TeamDoc } from '../team.schema.js';
import { PRODUCT_A, PRODUCT_B, teamReaderContract } from './team.reader.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

describe('MongoTeamReader', () => {
  let db: TestDatabase;
  let teams: Model<TeamDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTeamRepository;
  let reader: MongoTeamReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    teams = db.connection.model<TeamDoc>('Team', TeamSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([teams.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema);
    repository = new MongoTeamRepository(scoped(teams), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoTeamReader(scoped(teams));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([teams.deleteMany({}), outbox.deleteMany({})]);
  };

  teamReaderContract(() => Promise.resolve({ reader, repository, reset }));

  describe('what it asks the store', () => {
    it('asks for the fields of a row, sorted by the order of the list', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      expectOk(await repository.save(expectOk(Team.create({ productId: PRODUCT_A, name: 'Mesa de ayuda', level: 1 }, ctx))));
      const asked = vi.spyOn(teams.collection, 'find');
      await reader.page({ productId: PRODUCT_A, limit: 5 });
      expect(asked.mock.calls[0]?.[1]).toMatchObject({ projection: TEAM_LIST_PROJECTION, sort: TEAM_LIST_SORT });
      expect(TEAM_LIST_PROJECTION).not.toHaveProperty('version');
    });

    it('answers no query at all when a filter is not an id (the BSON conversion would throw)', () => {
      expect(teamListFilter({ productId: 'ada', limit: 5 })).toBeUndefined();
      expect(teamListFilter({ productId: PRODUCT_A, after: 'x', limit: 5 })).toBeUndefined();
      expect(teamListFilter({ productId: PRODUCT_A, limit: 5 })).toEqual({ productId: toBinary(PRODUCT_A) });
      expect(teamListFilter({ productId: PRODUCT_A, after: '00000000-0000-7000-8000-000000000100', limit: 5 })).toEqual({
        productId: toBinary(PRODUCT_A),
        _id: { $lt: toBinary('00000000-0000-7000-8000-000000000100') },
      });
    });
  });

  // The list of a product is a read of its newest teams: the query has an index that ends in the order of the page, so the planner reads in order and stops at the limit
  // instead of sorting what it found. On data: on an empty collection every candidate costs the same and the pick says nothing.
  describe('indexes: the list of a product is answered by an index, in order', () => {
    const seedMany = async (): Promise<void> => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      for (let i = 0; i < 60; i += 1) {
        const productId = i % 4 === 0 ? PRODUCT_A : PRODUCT_B; // 15 teams of A among 45 of B
        expectOk(await repository.save(expectOk(Team.create({ productId, name: `Team ${i}`, level: i + 2 }, ctx))));
      }
    };
    const plan = async (criteria: { productId: string; after?: string; limit: number }): Promise<{ text: string; examined: number; returned: number }> => {
      const filter = teamListFilter(criteria);
      expect(filter).toBeDefined();
      // What the chokepoint sends: the filter of the page within the tenant.
      const explained = (await teams.collection.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }, { projection: TEAM_LIST_PROJECTION, sort: TEAM_LIST_SORT, limit: criteria.limit }).explain('executionStats')) as {
        queryPlanner: { winningPlan: unknown };
        executionStats: { totalDocsExamined: number; nReturned: number };
      };
      return { text: JSON.stringify(explained.queryPlanner.winningPlan), examined: explained.executionStats.totalDocsExamined, returned: explained.executionStats.nReturned };
    };

    it.each<[string, { productId: string; after?: string; limit: number }]>([
      ['the first page of a product', { productId: PRODUCT_A, limit: 6 }],
      ['the second page of a product', { productId: PRODUCT_A, limit: 6, after: '00000000-0000-7000-8000-000000000040' }],
    ])('%s: an index scan, no collection scan and no sort stage', async (_, criteria) => {
      await seedMany();
      const { text } = await plan(criteria);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
    });

    it('reads only the teams of the product for a page: the index starts at the product and ends in the order of the list', async () => {
      await seedMany();
      const { text, examined, returned } = await plan({ productId: PRODUCT_A, limit: 6 });
      expect(text).toContain('tenantId_1_productId_1__id_-1');
      expect([examined, returned]).toEqual([6, 6]);
    });

    it('has the index that serves the list, ending in the order of the page', async () => {
      const keys = (await teams.collection.indexes()).map((i) => JSON.stringify(i.key));
      expect(keys).toContain(JSON.stringify({ tenantId: 1, productId: 1, _id: -1 }));
    });
  });
});
