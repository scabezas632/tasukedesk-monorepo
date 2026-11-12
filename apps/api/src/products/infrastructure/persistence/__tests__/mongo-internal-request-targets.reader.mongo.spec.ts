import { productsEventSchemas, productsTopicEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { Product } from '../../../domain/product.js';
import { INTERNAL_REQUEST_TARGET_FILTER, INTERNAL_REQUEST_TARGET_PROJECTION, MongoInternalRequestTargetsReader } from '../mongo-internal-request-targets.reader.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoTopicTreeRepository } from '../mongo-topic-tree.repository.js';
import { TOPIC_TREE_PROJECTION } from '../mongo-topic.reader.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { TopicTreeSchema } from '../topic-tree.schema.js';
import type { TopicTreeDoc } from '../topic-tree.schema.js';
import { internalRequestTargetsReaderContract } from './internal-request-targets.reader.contract.js';

describe('MongoInternalRequestTargetsReader', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let trees: Model<TopicTreeDoc>;
  let outbox: Model<OutboxDoc>;
  let productRepository: MongoProductRepository;
  let treeRepository: MongoTopicTreeRepository;
  let reader: MongoInternalRequestTargetsReader;
  let resetDirectory: () => Promise<void>;

  beforeAll(async () => {
    db = await openTestDatabase();
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    trees = db.connection.model<TopicTreeDoc>('TopicTree', TopicTreeSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), trees.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsEventSchemas, ...productsTopicEventSchemas })) schemas.register(type, schema);
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    const built = await testDirectory(db);
    resetDirectory = built.reset;
    productRepository = new MongoProductRepository(scoped(products), writer, built.directory);
    treeRepository = new MongoTopicTreeRepository(scoped(trees), writer);
    reader = new MongoInternalRequestTargetsReader(scoped(products), scoped(trees));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([products.deleteMany({}), trees.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  internalRequestTargetsReaderContract(() => Promise.resolve({ reader, products: productRepository, trees: treeRepository, reset }));

  describe('what it asks the store', () => {
    it('asks for the active products with the flag on, reading only their name, and then the topics of those products alone', async () => {
      await reset();
      const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
      const product = expectOk(Product.create({ name: 'TI', prefix: 'TI', timeZone: 'America/Santiago' }, ctx));
      product.configureInternalRequests(true, ctx);
      expectOk(await productRepository.save(product));
      const askedProducts = vi.spyOn(products.collection, 'find');
      const askedTrees = vi.spyOn(trees.collection, 'find');
      await reader.list();
      expect(askedProducts.mock.calls[0]?.[0]).toMatchObject(INTERNAL_REQUEST_TARGET_FILTER);
      expect(askedProducts.mock.calls[0]?.[1]).toMatchObject({ projection: INTERNAL_REQUEST_TARGET_PROJECTION });
      expect(INTERNAL_REQUEST_TARGET_FILTER).toEqual({ receivesInternalRequests: true, active: true });
      expect(INTERNAL_REQUEST_TARGET_PROJECTION).toEqual({ name: 1 });
      expect(askedTrees.mock.calls[0]?.[1]).toMatchObject({ projection: TOPIC_TREE_PROJECTION });
    });

    it('asks nothing of the topics when no product receives internal requests', async () => {
      await reset();
      const askedTrees = vi.spyOn(trees.collection, 'find');
      expect(await reader.list()).toEqual([]);
      expect(askedTrees).not.toHaveBeenCalled();
    });
  });
});
