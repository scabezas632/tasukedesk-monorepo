import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CreateComponentGroup } from '../../../application/service-catalog-administration.js';
import { ServiceCatalogPolicy } from '../../../application/service-catalog.policy.js';
import { MongoServiceCatalogRepository } from '../mongo-service-catalog.repository.js';
import { ServiceCatalogSchema } from '../service-catalog.schema.js';
import type { ServiceCatalogDoc } from '../service-catalog.schema.js';
import { serviceCatalogRepositoryContract } from './service-catalog.repository.contract.js';

describe('the Mongo catalog of components', () => {
  let db: TestDatabase;
  let docs: Model<ServiceCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let catalogs: MongoServiceCatalogRepository;
  let transactions: MongoTransactionRunner;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<ServiceCatalogDoc>('ServiceCatalog', ServiceCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema); // the real contracts
    transactions = new MongoTransactionRunner(db.connection);
    catalogs = new MongoServiceCatalogRepository(scoped(docs), new AggregateWriter(transactions, outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  const reset = async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})]));

  serviceCatalogRepositoryContract(() =>
    Promise.resolve({
      catalogs,
      reset,
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('keeps one document and every group when two first writes race', async () => {
    await reset();
    const create = new CreateComponentGroup({
      catalogs,
      bulletins: { names: () => Promise.resolve(false) },
      widgets: { widgets: () => Promise.resolve([]) },
      policy: new ServiceCatalogPolicy(),
      unitOfWork: transactions,
      contexts: new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()),
    });
    const actor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '019a0000-0000-7000-8000-0000000000f1', tenantAdmin: true, memberships: [], teamIds: [] } as const;
    const answers = await Promise.all(['A', 'B'].map((name) => create.execute({ actor, name })));
    const created = answers.filter((answer) => answer.isOk()).length;
    for (const answer of answers) if (answer.isErr()) expect(answer.unwrapErr().code).toBe('CONCURRENT_MODIFICATION');
    expect(await docs.countDocuments({})).toBe(1);
    expect((await catalogs.findByTenant(TEST_TENANT_ID)).unwrap().toSnapshot().groups).toHaveLength(created);
    expect(created).toBeGreaterThan(0);
  });
});
