import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { CourseSchema } from '../course.schema.js';
import type { CourseDoc } from '../course.schema.js';
import { MongoCourseRepository } from '../mongo-course.repository.js';
import { courseRepositoryContract } from './course.repository.contract.js';

describe('the Mongo store of the courses', () => {
  let db: TestDatabase;
  let docs: Model<CourseDoc>;
  let outbox: Model<OutboxDoc>;
  let courses: MongoCourseRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<CourseDoc>('Course', CourseSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema); // the real contracts
    courses = new MongoCourseRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  courseRepositoryContract(() =>
    Promise.resolve({
      courses,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );
});
