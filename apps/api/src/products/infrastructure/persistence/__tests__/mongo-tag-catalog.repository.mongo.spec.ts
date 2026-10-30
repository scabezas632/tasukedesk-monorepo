import { productsTagEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID, contextOfCurrentTenant, scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TagCatalog } from '../../../domain/tag-catalog.js';
import { MongoTagCatalogRepository } from '../mongo-tag-catalog.repository.js';
import { TagCatalogSchema } from '../tag-catalog.schema.js';
import type { TagCatalogDoc } from '../tag-catalog.schema.js';
import { tagCatalogRepositoryContract } from './tag-catalog.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoTagCatalogRepository', () => {
  let db: TestDatabase;
  let catalogs: Model<TagCatalogDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTagCatalogRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    catalogs = db.connection.model<TagCatalogDoc>('TagCatalog', TagCatalogSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([catalogs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsTagEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTagCatalogRepository(scoped(catalogs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([catalogs.deleteMany({}), outbox.deleteMany({})]);
  };

  tagCatalogRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

  it('writes the events with the aggregate, validated against the tag contracts, without the names', async () => {
    await reset();
    const catalog = expectOk(TagCatalog.open(PRODUCT));
    const tag = expectOk(catalog.addTag({ name: 'Secret tag name', color: 'red' }, ctx()));
    expectOk(catalog.renameTag(tag, 'Secret new name', ctx()));
    expectOk(await repository.save(catalog));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([
      ['products.tag-added', 'TagCatalog', PRODUCT],
      ['products.tag-renamed', 'TagCatalog', PRODUCT],
    ]);
    expect(rows.map((r) => r.payload)).toEqual([
      { productId: PRODUCT, tagId: tag },
      { productId: PRODUCT, tagId: tag },
    ]);
    expect(JSON.stringify(rows)).not.toContain('Secret');
  });

  it('stores one document per product with the ids as BSON UUIDs, and only the fields of a tag', async () => {
    await reset();
    const catalog = expectOk(TagCatalog.open(PRODUCT));
    expectOk(catalog.addTag({ name: 'Churn', color: null }, ctx()));
    expectOk(await repository.save(catalog));
    const raw = await catalogs.collection.findOne({});
    const subType = (value: unknown): number => (value as { sub_type: number }).sub_type;
    const [tag] = (raw?.['tags'] ?? []) as Record<string, unknown>[];
    expect([subType(raw?._id), subType(tag?.['id'])]).toEqual([4, 4]);
    expect(tag?.['color']).toBeNull();
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'tags', 'tenantId', 'version']);
    expect(Object.keys(tag ?? {}).sort()).toEqual(['archived', 'color', 'id', 'name']);
  });

  it('reads a tag whose color is missing as a tag without color', async () => {
    await reset();
    const id = '00000000-0000-7000-8000-00000000f00a';
    await catalogs.collection.insertOne({ _id: toBinary(PRODUCT), tenantId: toBinary(TEST_TENANT_ID), version: 1, tags: [{ id: toBinary(id), name: 'Churn', archived: false }] } as never);
    expect((await repository.findByTag(id)).unwrap().toSnapshot()).toEqual({ id: PRODUCT, version: 1, tags: [{ id, name: 'Churn', color: null, archived: false }] });
  });

  it('has no unique index on names (the aggregate checks them) and finds a catalog by a tag id through an index', async () => {
    const indexes = await catalogs.collection.indexes();
    expect(indexes.filter((i) => i.unique === true && i.name !== '_id_')).toEqual([]);
    expect(indexes.map((i) => i.key)).toContainEqual({ tenantId: 1, 'tags.id': 1 });
  });

  it('lets only one of two concurrent first tags of a product win, leaving no outbox row for the loser', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const [a, b] = [expectOk(TagCatalog.open(PRODUCT)), expectOk(TagCatalog.open(PRODUCT))];
      expectOk(a.addTag({ name: 'Churn', color: null }, ctx()));
      expectOk(b.addTag({ name: 'Ventas', color: null }, ctx()));
      const results = await Promise.all([repository.save(a), repository.save(b)]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ConcurrencyError);
      expect(await catalogs.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1);
    }
  });
});
