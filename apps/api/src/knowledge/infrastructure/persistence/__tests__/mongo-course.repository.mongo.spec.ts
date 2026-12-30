import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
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
import { Course } from '../../../domain/course.js';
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

  it('reads one that was written before it could say who it is for (ADR-0178 §2)', async () => {
    const actor = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-28T12:00:00.000Z')), new FakeIdGenerator()).create({ actor }));
    const translations = [{ language: 'en', title: 'First steps', description: 'To begin.' }] as const;
    const course = expectOk(Course.create({ productId: '00000000-0000-7000-8000-0000000000aa', content: { title: 'Primeros pasos', description: 'Para empezar.', articleIds: [], certificate: false, translations } }, ctx));
    expectOk(await courses.save(course));
    await docs.collection.updateOne({}, { $unset: { audience: 1, 'translations.$[].audience': 1 } });
    expect((await courses.findById(course.id)).unwrap().toSnapshot().content).toMatchObject({ audience: '', translations: [{ language: 'en', audience: '' }] });
  });

  it('reads a drawing that was chosen before it had two variants in the first (ADR-0184)', async () => {
    const actor = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } as const;
    const ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-28T12:00:00.000Z')), new FakeIdGenerator()).create({ actor }));
    const image = { kind: 'DRAWING', drawing: 'CHART', variant: 'SECOND' } as const;
    const course = expectOk(Course.create({ productId: '00000000-0000-7000-8000-0000000000aa', content: { title: 'Primeros pasos', description: 'Para empezar.', articleIds: [], certificate: false, image } }, ctx));
    expectOk(await courses.save(course));
    expect((await courses.findById(course.id)).unwrap().toSnapshot().content.image).toEqual(image);
    await docs.collection.updateOne({}, { $unset: { 'image.variant': 1 } });
    expect((await courses.findById(course.id)).unwrap().toSnapshot().content.image).toEqual({ ...image, variant: 'FIRST' });
  });
});
