import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { productsEventSchemas, productsStatusEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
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
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import { Workflow } from '../../../domain/workflow.js';
import { MongoWorkflowReader, WORKFLOW_VERSION_SUMMARY_PROJECTION } from '../mongo-workflow.reader.js';
import { MongoWorkflowRepository } from '../mongo-workflow.repository.js';
import { WorkflowSchema } from '../workflow.schema.js';
import type { WorkflowDoc } from '../workflow.schema.js';
import { PRODUCT_A, PRODUCT_B, workflowReaderContract } from './workflow.reader.contract.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

describe('MongoWorkflowReader', () => {
  let db: TestDatabase;
  let workflows: Model<WorkflowDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoWorkflowRepository;
  let reader: MongoWorkflowReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    workflows = db.connection.model<WorkflowDoc>('Workflow', WorkflowSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([workflows.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas })) schemas.register(type, schema);
    repository = new MongoWorkflowRepository(scoped(workflows), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoWorkflowReader(scoped(workflows));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([workflows.deleteMany({}), outbox.deleteMany({})]);
  };

  workflowReaderContract(() => Promise.resolve({ reader, repository, reset }));

  // The list of a product is a read of its newest versions: the unique index (productId, number) that guards the publishing also ends in the order of the page, so the planner
  // reads it backwards and stops at the limit instead of sorting. On data: on an empty collection every candidate costs the same and the pick says nothing.
  describe('indexes: the list of a product is answered by the index of its versions, in order', () => {
    const seedMany = async (): Promise<void> => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      for (const productId of [PRODUCT_A, PRODUCT_B]) {
        const seeded = StatusCatalog.seed(productId, ctx);
        expectOk(await repository.save(Workflow.seedDefault(productId, seeded.ids, seeded.catalog, ctx)));
        for (let basedOn = 1; basedOn < 30; basedOn += 1) {
          const next = expectOk(
            Workflow.publish({ productId, basedOn, transitions: [{ fromStatusId: seeded.ids.NEW, toStatusId: seeded.ids.IN_PROGRESS }] }, seeded.catalog, ctx),
          );
          expectOk(await repository.save(next));
        }
      }
    };

    it('asks for the product, in the order of the list, with the fields of a summary and the size of the version, through the driver', async () => {
      await seedMany();
      const asked = vi.spyOn(workflows.collection, 'find');
      await reader.page({ productId: PRODUCT_A, limit: 5 });
      expect(asked.mock.calls[0]?.[0]).toEqual({ productId: toBinary(PRODUCT_A), tenantId: toBinary(TEST_TENANT_ID) });
      expect(asked.mock.calls[0]?.[1]).toEqual({ projection: { ...WORKFLOW_VERSION_SUMMARY_PROJECTION, tenantId: 1 }, sort: { number: -1 }, limit: 5 });
      expect(JSON.stringify(WORKFLOW_VERSION_SUMMARY_PROJECTION)).not.toContain('"transitions":1');
    });

    it('reads only the versions of the product for a page, in order: an index scan, no collection scan and no sort stage', async () => {
      await seedMany();
      const explained = (await workflows.collection
        .find({ productId: (await workflows.findOne({}, { productId: 1 }).lean())?.productId, tenantId: toBinary(TEST_TENANT_ID) } as never, { sort: { number: -1 }, limit: 6 }) // what the chokepoint sends
        .explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
      const text = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(text).toContain('IXSCAN');
      expect(text).not.toContain('COLLSCAN');
      expect(text).not.toContain('"stage":"SORT"');
      expect(text).toContain('tenantId_1_productId_1_number_1');
      expect([explained.executionStats.totalDocsExamined, explained.executionStats.nReturned]).toEqual([6, 6]);
    });

    it('has the unique index that serves the list, ending in the order of the page', async () => {
      const indexes = await workflows.collection.indexes();
      expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, productId: 1, number: 1 }))?.unique).toBe(true);
    });
  });
});
