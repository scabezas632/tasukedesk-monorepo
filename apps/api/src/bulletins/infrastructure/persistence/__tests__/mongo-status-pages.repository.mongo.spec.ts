import { bulletinsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { TenantIsolationError } from '../../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { StatusPages } from '../../../domain/status-pages.js';
import { MongoStatusPagesRepository } from '../mongo-status-pages.repository.js';
import { StatusPagesSchema } from '../status-pages.schema.js';
import type { StatusPagesDoc } from '../status-pages.schema.js';
import { statusPagesRepositoryContract } from './status-pages.repository.contract.js';

describe('the Mongo store of the public pages', () => {
  let db: TestDatabase;
  let docs: Model<StatusPagesDoc>;
  let outbox: Model<OutboxDoc>;
  let pages: MongoStatusPagesRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    docs = db.connection.model<StatusPagesDoc>('StatusPages', StatusPagesSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([docs.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(bulletinsEventSchemas)) schemas.register(type, schema); // the real contracts
    pages = new MongoStatusPagesRepository(scoped(docs), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  statusPagesRepositoryContract(() =>
    Promise.resolve({
      pages,
      reset: async () => void (await Promise.all([docs.deleteMany({}), outbox.deleteMany({})])),
      events: async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload })),
    }),
  );

  it('refuses to save those of another organization, before it writes anything', async () => {
    await expect(pages.save(StatusPages.open(OTHER_TENANT_ID))).rejects.toBeInstanceOf(TenantIsolationError);
  });
});
