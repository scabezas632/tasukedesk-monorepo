import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { MongoTagCatalogRepository } from '../../../../products/infrastructure/persistence/mongo-tag-catalog.repository.js';
import { MongoTopicTreeRepository } from '../../../../products/infrastructure/persistence/mongo-topic-tree.repository.js';
import { TagCatalogSchema } from '../../../../products/infrastructure/persistence/tag-catalog.schema.js';
import type { TagCatalogDoc } from '../../../../products/infrastructure/persistence/tag-catalog.schema.js';
import { TopicTreeSchema } from '../../../../products/infrastructure/persistence/topic-tree.schema.js';
import type { TopicTreeDoc } from '../../../../products/infrastructure/persistence/topic-tree.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { RepositoryResolutionCatalogReader } from '../repository-resolution-catalog.reader.js';

const id = (n: number): string => `00000000-0000-7000-8000-00000000c${n.toString(16).padStart(3, '0')}`;
const PRODUCT = id(1);

/** ADR-0165: the names a product gives to its tags and topics, over the stored catalogs. */
describe('RepositoryResolutionCatalogReader', () => {
  let db: TestDatabase;
  let reader: RepositoryResolutionCatalogReader;
  const tags = (product: string) => inTenant(TEST_TENANT_ID, () => reader.tagNamesOf(product));
  const topics = (product: string) => inTenant(TEST_TENANT_ID, () => reader.topicNamesOf(product));

  beforeAll(async () => {
    db = await openTestDatabase();
    const catalogs = db.connection.model<TagCatalogDoc>('TagCatalog', TagCatalogSchema);
    const trees = db.connection.model<TopicTreeDoc>('TopicTree', TopicTreeSchema);
    await Promise.all([catalogs.init(), trees.init()]);
    const doc = { _id: toBinary(PRODUCT), tenantId: toBinary(TEST_TENANT_ID), version: 1 };
    await db.connection.collection(catalogs.collection.collectionName).insertOne({ ...doc, tags: [{ id: toBinary(id(2)), name: 'Billing', color: null, archived: false }, { id: toBinary(id(3)), name: 'Old', color: null, archived: true }] } as never);
    await db.connection.collection(trees.collection.collectionName).insertOne({ ...doc, topics: [{ id: toBinary(id(4)), parentTopicId: null, name: 'Invoices', archived: false }, { id: toBinary(id(5)), parentTopicId: toBinary(id(4)), name: 'Refunds', archived: true }] } as never);
    const noWrites = {} as never;
    reader = new RepositoryResolutionCatalogReader(new MongoTagCatalogRepository(scoped(catalogs), noWrites), new MongoTopicTreeRepository(scoped(trees), noWrites));
  });
  afterAll(async () => {
    await db.close();
  });

  it('answers the names by id, archived ones included', async () => {
    expect([...(await tags(PRODUCT))]).toEqual([[id(2), 'Billing'], [id(3), 'Old']]);
    expect([...(await topics(PRODUCT))]).toEqual([[id(4), 'Invoices'], [id(5), 'Refunds']]);
  });

  it('answers nothing for a product without them, or of another tenant', async () => {
    expect(await tags(id(9))).toEqual(new Map());
    expect(await topics(id(9))).toEqual(new Map());
    expect(await inTenant(OTHER_TENANT_ID, () => reader.tagNamesOf(PRODUCT))).toEqual(new Map());
  });
});
