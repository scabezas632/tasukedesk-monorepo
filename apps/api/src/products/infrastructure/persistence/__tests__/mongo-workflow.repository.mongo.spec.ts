import { productsEventSchemas, productsStatusEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import { Workflow } from '../../../domain/workflow.js';
import { MongoWorkflowRepository } from '../mongo-workflow.repository.js';
import { WorkflowSchema } from '../workflow.schema.js';
import type { WorkflowDoc } from '../workflow.schema.js';
import { workflowRepositoryContract } from './workflow.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000dd';

describe('MongoWorkflowRepository', () => {
  let db: TestDatabase;
  let workflows: Model<WorkflowDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoWorkflowRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    workflows = db.connection.model<WorkflowDoc>('Workflow', WorkflowSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([workflows.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsStatusEventSchemas, ...productsWorkflowEventSchemas })) schemas.register(type, schema);
    repository = new MongoWorkflowRepository(scoped(workflows), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([workflows.deleteMany({}), outbox.deleteMany({})]);
  };

  workflowRepositoryContract(() => Promise.resolve({ repository, reset }));

  const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const seeded = StatusCatalog.seed(PRODUCT, ctx);
  const aVersion = (number: number): Workflow =>
    expectOk(Workflow.publish({ productId: PRODUCT, basedOn: number === 1 ? null : number - 1, transitions: [{ fromStatusId: seeded.ids.NEW, toStatusId: seeded.ids.IN_PROGRESS, conditions: { teamIds: [TEAM] } }] }, seeded.catalog, ctx));

  it('writes the event with the aggregate, validated against the workflow contract', async () => {
    await reset();
    const workflow = aVersion(1);
    expectOk(await repository.save(workflow));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId), r.payload])).toEqual([
      ['products.workflow-version-published', 'Workflow', workflow.id, { productId: PRODUCT, workflowId: workflow.id, from: null, to: 1 }],
    ]);
  });

  it('stores the ids, the transitions and the team ids as BSON UUIDs (never text), one document per version', async () => {
    await reset();
    expectOk(await repository.save(aVersion(1)));
    const raw = await workflows.collection.findOne({});
    const subtype = (value: unknown): number => (value as { sub_type: number }).sub_type;
    const transition = (raw?.['transitions'] as Array<{ fromStatusId: unknown; toStatusId: unknown; conditions: { teamIds: unknown[] } }>)[0]!;
    expect([raw?._id, raw?.['productId'], transition.fromStatusId, transition.toStatusId, ...transition.conditions.teamIds].map(subtype)).toEqual([4, 4, 4, 4, 4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'number', 'productId', 'publishedAt', 'tenantId', 'transitions', 'version']);
  });

  it('has exactly one unique index besides _id: (productId, number), so a version number is published once per product', async () => {
    const unique = (await workflows.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tenantId: 1, productId: 1, number: 1 }]);
  });

  it('lets only one of two concurrent publications of the same number win, leaving no outbox row for the loser', async () => {
    for (let round = 1; round <= 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aVersion(2)), repository.save(aVersion(2))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ConcurrencyError);
      expect(await workflows.countDocuments({ number: 2 })).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // the loser's transaction rolled its event back
    }
  });
});
