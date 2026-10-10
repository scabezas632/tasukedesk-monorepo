import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { productsTopicEventSchemas } from '@tasuke/contracts';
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
import { TopicTree } from '../../../domain/topic-tree.js';
import { MongoTopicReader, TOPIC_TREE_PROJECTION } from '../mongo-topic.reader.js';
import { MongoTopicTreeRepository } from '../mongo-topic-tree.repository.js';
import { TopicTreeSchema } from '../topic-tree.schema.js';
import type { TopicTreeDoc } from '../topic-tree.schema.js';
import { PRODUCT_A, topicReaderContract } from './topic.reader.contract.js';
import { TEST_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';

describe('MongoTopicReader', () => {
  let db: TestDatabase;
  let trees: Model<TopicTreeDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTopicTreeRepository;
  let reader: MongoTopicReader;

  beforeAll(async () => {
    db = await openTestDatabase();
    trees = db.connection.model<TopicTreeDoc>('TopicTree', TopicTreeSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([trees.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsTopicEventSchemas)) schemas.register(type, schema);
    repository = new MongoTopicTreeRepository(scoped(trees), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    reader = new MongoTopicReader(scoped(trees));
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([trees.deleteMany({}), outbox.deleteMany({})]);
  };

  topicReaderContract(() => Promise.resolve({ reader, repository, reset }));

  describe('what it asks the store', () => {
    it('reads the one tree of the product by its id, asking for the topics and not the version', async () => {
      await reset();
      const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      const tree = expectOk(TopicTree.plant(PRODUCT_A));
      expectOk(tree.addTopic({ name: 'Facturación', parentTopicId: null }, ctx));
      expectOk(await repository.save(tree));
      const asked = vi.spyOn(trees, 'findOne');
      await reader.page({ productId: PRODUCT_A, limit: 5 });
      expect(asked).toHaveBeenCalledTimes(1);
      expect(asked.mock.calls[0]?.[0]).toEqual({ _id: toBinary(PRODUCT_A), tenantId: toBinary(TEST_TENANT_ID) }); // by its id, within the tenant
      expect(asked.mock.calls[0]?.[1]).toEqual({ ...TOPIC_TREE_PROJECTION, tenantId: 1 }); // the tenant is read too, to check the owner
      expect(TOPIC_TREE_PROJECTION).not.toHaveProperty('version');
    });

    it('asks nothing when the product or the cursor is not an id (the BSON conversion would throw)', async () => {
      const asked = vi.spyOn(trees, 'findById');
      expect(await reader.page({ productId: 'ada', limit: 5 })).toEqual([]);
      expect(await reader.page({ productId: PRODUCT_A, after: 'x', limit: 5 })).toEqual([]);
      expect(asked).not.toHaveBeenCalled();
    });
  });
});
