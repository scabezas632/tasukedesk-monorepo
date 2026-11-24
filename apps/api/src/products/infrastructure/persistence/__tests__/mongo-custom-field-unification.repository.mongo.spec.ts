import { productsCustomFieldEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { CUSTOM_FIELD_UNIFICATIONS_COLLECTION, CustomFieldUnificationSchema } from '../custom-field-unification.schema.js';
import type { CustomFieldUnificationDoc } from '../custom-field-unification.schema.js';
import { MongoCustomFieldUnificationRepository } from '../mongo-custom-field-unification.repository.js';
import { customFieldUnificationRepositoryContract } from './custom-field-unification.repository.contract.js';

describe('MongoCustomFieldUnificationRepository', () => {
  let db: TestDatabase;
  let unifications: Model<CustomFieldUnificationDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoCustomFieldUnificationRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    unifications = db.connection.model<CustomFieldUnificationDoc>('CustomFieldUnification', CustomFieldUnificationSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([unifications.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsCustomFieldEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoCustomFieldUnificationRepository(scoped(unifications), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });

  customFieldUnificationRepositoryContract(() => Promise.resolve({ repository, reset: async () => void (await Promise.all([unifications.deleteMany({}), outbox.deleteMany({})])) }));

  it('is stored in custom_field_unifications', () => {
    expect(CUSTOM_FIELD_UNIFICATIONS_COLLECTION).toBe('custom_field_unifications');
    expect(unifications.collection.collectionName).toBe('custom_field_unifications');
  });
});
