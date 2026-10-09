import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AggregateWriter } from '../src/shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../src/shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../src/shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../src/shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../src/shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../src/shared/infrastructure/persistence/outbox.schema.js';
import { FakeClock } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { DefaultDomainContextFactory } from '../src/shared/kernel/domain-context.js';
import { openTestDatabase } from './support/mongo.js';
import type { TestDatabase } from './support/mongo.js';
import { expectOk } from './support/result.js';
import { MongoSampleRepository, SampleSchema } from './support/sample/mongo-sample.repository.js';
import type { SampleDoc } from './support/sample/mongo-sample.repository.js';
import { Sample } from './support/sample/sample.js';
import { sampleRepositoryContract } from './support/sample/sample-repository.contract.js';
import { TEST_TENANT_ID } from './support/tenant.js';

describe('MongoSampleRepository', () => {
  let db: TestDatabase;
  let samples: Model<SampleDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoSampleRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    samples = db.connection.model<SampleDoc>('Sample', SampleSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([samples.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    schemas.register('sample.created', z.strictObject({ sampleId: z.string(), label: z.string() }));
    schemas.register('sample.renamed', z.strictObject({ sampleId: z.string(), from: z.string(), to: z.string() }));
    repository = new MongoSampleRepository(samples, new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  sampleRepositoryContract(() => Promise.resolve({
    repository,
    reset: async () => {
      await Promise.all([samples.deleteMany({}), outbox.deleteMany({})]);
    },
  }));

  it('writes the aggregate and its events together, with the aggregate version after the change', async () => {
    await Promise.all([samples.deleteMany({}), outbox.deleteMany({})]);
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const sample = expectOk(Sample.create('first', ctx));
    expectOk(await repository.save(sample));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateVersion, r.status])).toEqual([['sample.created', 1, 'pending']]);
  });
});
