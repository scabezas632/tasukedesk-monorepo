import { productsEventSchemas, productsStatusEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import { fromBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StatusCatalog } from '../../../domain/status-catalog.js';
import { MongoStatusCatalogRepository } from '../mongo-status-catalog.repository.js';
import { StatusCatalogSchema } from '../status-catalog.schema.js';
import type { StatusCatalogDoc } from '../status-catalog.schema.js';
import { statusCatalogRepositoryContract } from './status-catalog.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoStatusCatalogRepository', () => {
  let db: TestDatabase;
  let catalogs: Model<StatusCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoStatusCatalogRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    catalogs = db.connection.model<StatusCatalogDoc>('StatusCatalog', StatusCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([catalogs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsStatusEventSchemas })) schemas.register(type, schema); // the real contracts
    repository = new MongoStatusCatalogRepository(scoped(catalogs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([catalogs.deleteMany({}), outbox.deleteMany({})]);
  };

  statusCatalogRepositoryContract(() => Promise.resolve({ repository, reset }));

  const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

  it('writes the event with the aggregate, validated against the status contracts, without any status name', async () => {
    await reset();
    expectOk(await repository.save(StatusCatalog.seed(PRODUCT, ctx).catalog));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([['products.status-catalog-seeded', 'StatusCatalog', PRODUCT]]);
    expect(JSON.stringify(rows)).not.toMatch(/Nuevo|Resuelto|Cerrado/);
  });

  it('stores the product id, the status ids and the default as BSON UUIDs (never text) in one document per product', async () => {
    await reset();
    expectOk(await repository.save(StatusCatalog.seed(PRODUCT, ctx).catalog));
    const raw = await catalogs.collection.findOne({});
    const subtype = (value: unknown): number => (value as { sub_type: number }).sub_type;
    expect(subtype(raw?._id)).toBe(4); // Binary subtype 4: UUID (ADR-0018)
    expect(subtype(raw?.['defaultNewStatusId'])).toBe(4);
    expect((raw?.['statuses'] as Array<{ id: unknown }>).map((s) => subtype(s.id))).toEqual([4, 4, 4, 4, 4, 4, 4, 4]);
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'defaultNewStatusId', 'statuses', 'tenantId', 'version']);
    expect(Object.keys((raw?.['statuses'] as object[])[0] ?? {}).sort()).toEqual(['archived', 'category', 'id', 'name', 'syncRole']);
    expect(await catalogs.countDocuments()).toBe(1);
  });

  it('needs no index besides _id: the product id IS the id, so a second catalog for a product cannot exist', async () => {
    expect((await catalogs.collection.indexes()).map((i) => i.name)).toEqual(['_id_']);
  });
});
