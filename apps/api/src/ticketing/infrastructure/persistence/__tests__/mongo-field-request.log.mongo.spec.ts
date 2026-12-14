import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { FieldRequestSchema, MongoFieldRequestLog } from '../mongo-field-request.log.js';
import type { FieldRequestDoc } from '../mongo-field-request.log.js';
import { fieldRequestLogContract } from './field-request.log.contract.js';

describe('MongoFieldRequestLog', () => {
  let db: TestDatabase;
  let requests: Model<FieldRequestDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    requests = db.connection.model<FieldRequestDoc>('FieldRequest', FieldRequestSchema);
    await requests.init();
  });
  afterAll(async () => {
    await db.close();
  });

  fieldRequestLogContract(async () => {
    await requests.deleteMany({});
    return new MongoFieldRequestLog(scoped(requests));
  });

  it('keeps ids and an instant only, and reads the requests of a ticket by its index', async () => {
    const log = new MongoFieldRequestLog(scoped(requests));
    await requests.deleteMany({});
    const at = new Date('2026-12-14T12:00:00.000Z');
    const id = (n: number): string => `00000000-0000-7000-8000-0000000${String(n).padStart(5, '0')}`;
    await log.record({ id: id(1), ticketId: id(10), contactId: id(20), ruleId: id(30), fieldIds: [id(41)], requestedAt: at, expiresAt: null });
    const doc = await requests.collection.findOne({});
    expect(Object.keys(doc ?? {}).sort()).toEqual(['_id', 'contactId', 'expiresAt', 'fieldIds', 'requestedAt', 'ruleId', 'tenantId', 'ticketId']);
    expect((await requests.collection.indexes()).map((index) => JSON.stringify(index.key))).toContain('{"tenantId":1,"ticketId":1}');
  });
});
