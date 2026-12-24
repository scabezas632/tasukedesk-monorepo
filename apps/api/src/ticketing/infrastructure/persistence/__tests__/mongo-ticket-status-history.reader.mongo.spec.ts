import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { MongoTicketActivityStore } from '../mongo-ticket-activity.store.js';
import { MongoTicketStatusHistoryReader } from '../mongo-ticket-status-history.reader.js';
import { TicketActivitySchema } from '../ticket-activity.schema.js';
import type { TicketActivityDoc } from '../ticket-activity.schema.js';
import { ticketStatusHistoryContract } from './ticket-status-history.contract.js';

describe('MongoTicketStatusHistoryReader', () => {
  let db: TestDatabase;
  let model: Model<TicketActivityDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<TicketActivityDoc>('TicketActivity', TicketActivitySchema);
    await model.init();
  });
  afterAll(async () => {
    await db.close();
  });

  describe('contract', () =>
    ticketStatusHistoryContract(() =>
      Promise.resolve({
        store: new MongoTicketActivityStore(scoped(model)),
        reader: new MongoTicketStatusHistoryReader(scoped(model)),
        reset: async () => {
          await model.deleteMany({});
        },
      }),
    ));
});
