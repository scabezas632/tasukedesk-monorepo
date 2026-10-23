import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { MongoZendeskImportItemRepository } from '../../persistence/mongo-zendesk-import-item.repository.js';
import { ZendeskImportItemSchema } from '../../persistence/zendesk-import-item.schema.js';
import type { ZendeskImportItemDoc } from '../../persistence/zendesk-import-item.schema.js';
import { MongoZendeskImportItemReader } from '../mongo-zendesk-import-item.reader.js';
import { zendeskImportItemReaderContract } from './zendesk-import-item.reader.contract.js';

describe('Mongo Zendesk import item reader (ADR-0079 §5)', () => {
  let db: TestDatabase;
  let items: Model<ZendeskImportItemDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    items = db.connection.model<ZendeskImportItemDoc>('ZendeskImportItem', ZendeskImportItemSchema);
    await items.init();
  });
  afterAll(async () => {
    await db.close();
  });

  zendeskImportItemReaderContract(() =>
    Promise.resolve({
      repository: new MongoZendeskImportItemRepository(scoped(items)),
      reader: new MongoZendeskImportItemReader(scoped(items)),
      reset: async () => {
        await items.deleteMany({});
      },
    }),
  );
});
