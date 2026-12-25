import { knowledgeEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { KnowledgeSettingsSchema } from '../knowledge-settings.schema.js';
import type { KnowledgeSettingsDoc } from '../knowledge-settings.schema.js';
import { MongoKnowledgeSettingsRepository } from '../mongo-knowledge-settings.repository.js';
import { knowledgeSettingsContract } from './knowledge-settings.repository.contract.js';

describe('the Mongo settings of the academy', () => {
  let db: TestDatabase;
  let docs: Model<KnowledgeSettingsDoc>;
  let outbox: Model<OutboxDoc>;
  let settings: MongoKnowledgeSettingsRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<KnowledgeSettingsDoc>('KnowledgeSettings', KnowledgeSettingsSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(knowledgeEventSchemas)) schemas.register(type, schema);
    settings = new MongoKnowledgeSettingsRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  knowledgeSettingsContract(() =>
    Promise.resolve({
      settings,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('shows no company anything while what is kept is of before that could be decided', async () => {
    const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
    await docs.deleteMany({});
    await docs.collection.insertOne({ _id: toBinary(PRODUCT), tenantId: toBinary(TEST_TENANT_ID), version: 1, suggestsArticles: true, academyName: null, academyUrl: null, sharesCertificates: true, updatedAt: new Date('2026-12-24T12:00:00.000Z'), updatedBy: null } as never);
    expect((await settings.of(PRODUCT)).values).toEqual({ suggestsArticles: true, academyName: null, academyUrl: null, sharesCertificates: true, showsCompanyProgress: false });
    expect(await settings.showingCompanyProgress([PRODUCT])).toEqual([]);
  });
});
