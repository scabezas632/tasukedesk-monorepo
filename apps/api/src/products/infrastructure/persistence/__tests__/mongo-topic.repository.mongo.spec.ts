import { productsTopicEventSchemas } from '@tasuke/contracts';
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
import { TopicNameTakenError } from '../../../domain/topic.errors.js';
import { Topic } from '../../../domain/topic.js';
import { MongoTopicRepository } from '../mongo-topic.repository.js';
import { TopicSchema } from '../topic.schema.js';
import type { TopicDoc } from '../topic.schema.js';
import { topicRepositoryContract } from './topic.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';

describe('MongoTopicRepository', () => {
  let db: TestDatabase;
  let topics: Model<TopicDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTopicRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    topics = db.connection.model<TopicDoc>('Topic', TopicSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([topics.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsTopicEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTopicRepository(topics, new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([topics.deleteMany({}), outbox.deleteMany({})]);
  };

  topicRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two topics never share an id
  const aTopic = (name: string): Topic => expectOk(Topic.create({ productId: PRODUCT, name }, contexts.create({ actor: { type: 'SYSTEM', reason: 'test' } })));

  it('writes the event with the aggregate, validated against the topic contracts, without the name', async () => {
    await reset();
    const topic = aTopic('Secret topic name');
    expectOk(await repository.save(topic));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([['products.topic-added', 'Topic', topic.id]]);
    expect(JSON.stringify(rows)).not.toContain('Secret topic name');
  });

  it('stores the ids as BSON UUIDs and the normalized name key next to the name', async () => {
    await reset();
    expectOk(await repository.save(aTopic('Facturación')));
    const raw = await topics.collection.findOne({});
    expect([(raw?._id as unknown as { sub_type: number }).sub_type, (raw?.['productId'] as unknown as { sub_type: number }).sub_type]).toEqual([4, 4]);
    expect(raw).toMatchObject({ name: 'Facturación', nameKey: 'facturación', archived: false });
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'archived', 'name', 'nameKey', 'productId', 'version']);
  });

  it('backs the name rule with a unique PARTIAL index: only active topics are unique per product and name', async () => {
    const unique = (await topics.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => [i.key, i.partialFilterExpression])).toEqual([[{ productId: 1, nameKey: 1 }, { archived: false }]]);
  });

  it('lets only one of two concurrent creations of one name win, leaving no outbox row for the loser', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aTopic('Acceso')), repository.save(aTopic('ACCESO'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], TopicNameTakenError);
      expect(await topics.countDocuments({ archived: false })).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1);
    }
  });
});
