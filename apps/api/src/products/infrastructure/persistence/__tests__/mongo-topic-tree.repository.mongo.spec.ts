import { productsCustomFieldEventSchemas, productsTopicEventSchemas } from '@tasuke/contracts';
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
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { TopicTree } from '../../../domain/topic-tree.js';
import { MongoTopicTreeRepository } from '../mongo-topic-tree.repository.js';
import { TopicTreeSchema } from '../topic-tree.schema.js';
import type { TopicTreeDoc } from '../topic-tree.schema.js';
import { topicTreeRepositoryContract } from './topic-tree.repository.contract.js';
import { TEST_TENANT_ID, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoTopicTreeRepository', () => {
  let db: TestDatabase;
  let trees: Model<TopicTreeDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTopicTreeRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    trees = db.connection.model<TopicTreeDoc>('TopicTree', TopicTreeSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([trees.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries({ ...productsTopicEventSchemas, ...productsCustomFieldEventSchemas })) schemas.register(type, schema); // the real contracts
    repository = new MongoTopicTreeRepository(scoped(trees), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([trees.deleteMany({}), outbox.deleteMany({})]);
  };

  topicTreeRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two topics never share an id
  const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

  it('writes the events with the aggregate, validated against the topic contracts, without the names', async () => {
    await reset();
    const tree = expectOk(TopicTree.plant(PRODUCT));
    const parent = expectOk(tree.addTopic({ name: 'Secret parent name', parentTopicId: null }, ctx()));
    const child = expectOk(tree.addTopic({ name: 'Secret child name', parentTopicId: parent }, ctx()));
    expectOk(await repository.save(tree));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([
      ['products.topic-added', 'TopicTree', PRODUCT],
      ['products.topic-added', 'TopicTree', PRODUCT],
    ]);
    expect(rows.map((r) => r.payload)).toEqual([
      { productId: PRODUCT, topicId: parent, parentTopicId: null },
      { productId: PRODUCT, topicId: child, parentTopicId: parent },
    ]);
    expect(JSON.stringify(rows)).not.toContain('Secret');
  });

  it('stores one document per product with the ids as BSON UUIDs, and only the fields of a topic', async () => {
    await reset();
    const tree = expectOk(TopicTree.plant(PRODUCT));
    const parent = expectOk(tree.addTopic({ name: 'Aplicación Mobile', parentTopicId: null }, ctx()));
    expectOk(tree.addTopic({ name: 'Problema de Login', parentTopicId: parent }, ctx()));
    expectOk(await repository.save(tree));
    const raw = await trees.collection.findOne({});
    const subType = (value: unknown): number => (value as { sub_type: number }).sub_type;
    const [root, child] = (raw?.['topics'] ?? []) as Record<string, unknown>[];
    expect([subType(raw?._id), subType(root?.['id']), subType(child?.['id']), subType(child?.['parentTopicId'])]).toEqual([4, 4, 4, 4]);
    expect(root?.['parentTopicId']).toBeNull();
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'tenantId', 'topics', 'version']);
    expect(Object.keys(child ?? {}).sort()).toEqual(['archived', 'id', 'name', 'parentTopicId']);
  });

  // Review R3: what the store holds is read back exactly. A topic written without the field (a hand edit, an older writer) is a root, like one written with null.
  it('reads a topic whose parentTopicId is missing as a root, and a BSON UUID parent as the canonical id of its parent', async () => {
    await reset();
    const [root, child] = ['00000000-0000-7000-8000-00000000f00a', '00000000-0000-7000-8000-00000000f00b'];
    await trees.collection.insertOne({
      _id: toBinary(PRODUCT),
      tenantId: toBinary(TEST_TENANT_ID),
      version: 1,
      topics: [
        { id: toBinary(root), name: 'Raíz', archived: false },
        { id: toBinary(child), parentTopicId: toBinary(root), name: 'Hijo', archived: false },
      ],
    } as never);
    const byTopic = (await repository.findByTopic(child)).unwrap();
    expect(byTopic.toSnapshot()).toEqual({
      id: PRODUCT,
      version: 1,
      topics: [
        { id: root, parentTopicId: null, name: 'Raíz', archived: false },
        { id: child, parentTopicId: root, name: 'Hijo', archived: false },
      ],
    });
    expect((await repository.findByProduct(PRODUCT)).unwrap().depthOf(child)).toBe(2);
  });

  it('has no unique index on names (the aggregate checks them) and finds a tree by a topic id through an index', async () => {
    const indexes = await trees.collection.indexes();
    expect(indexes.filter((i) => i.unique === true && i.name !== '_id_')).toEqual([]);
    expect(indexes.map((i) => i.key)).toContainEqual({ tenantId: 1, 'topics.id': 1 });
  });

  it('lets only one of two concurrent first topics of a product win, leaving no outbox row for the loser', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const [a, b] = [expectOk(TopicTree.plant(PRODUCT)), expectOk(TopicTree.plant(PRODUCT))];
      expectOk(a.addTopic({ name: 'Acceso', parentTopicId: null }, ctx()));
      expectOk(b.addTopic({ name: 'Facturación', parentTopicId: null }, ctx()));
      const results = await Promise.all([repository.save(a), repository.save(b)]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ConcurrencyError);
      expect(await trees.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1);
    }
  });
});
