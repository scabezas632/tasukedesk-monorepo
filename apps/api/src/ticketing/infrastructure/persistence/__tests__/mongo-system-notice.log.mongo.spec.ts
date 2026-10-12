import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped } from '../../../../../test/support/tenant.js';
import { MongoSystemNoticeLog, MongoSystemNoticeQuota, SystemNoticeQuotaSchema, SystemNoticeSchema } from '../mongo-system-notice.log.js';
import type { SystemNoticeDoc, SystemNoticeQuotaDoc } from '../mongo-system-notice.log.js';
import { systemNoticeLogContract, systemNoticeQuotaContract } from './system-notice.log.contract.js';

describe('MongoSystemNoticeLog and MongoSystemNoticeQuota', () => {
  let db: TestDatabase;
  let notices: Model<SystemNoticeDoc>;
  let quotas: Model<SystemNoticeQuotaDoc>;
  beforeAll(async () => {
    db = await openTestDatabase();
    notices = db.connection.model<SystemNoticeDoc>('SystemNotice', SystemNoticeSchema);
    quotas = db.connection.model<SystemNoticeQuotaDoc>('SystemNoticeQuota', SystemNoticeQuotaSchema);
    await Promise.all([notices.init(), quotas.init()]);
  });
  afterAll(async () => {
    await db.close();
  });

  systemNoticeLogContract(() => Promise.resolve(new MongoSystemNoticeLog(scoped(notices))));
  systemNoticeQuotaContract(async (options) => {
    await quotas.deleteMany({});
    return new MongoSystemNoticeQuota(scoped(quotas), options);
  });

  it('keeps no address: the quota holds a keyed hash, the log ids and codes only', async () => {
    await quotas.deleteMany({});
    const quota = new MongoSystemNoticeQuota(scoped(quotas), { limit: 3, windowMs: 86_400_000 });
    await quota.admit({ productId: '00000000-0000-7000-8000-0000000000aa', kind: 'ACKNOWLEDGEMENT', recipient: 'jane@example.org', at: new Date() });
    const stored = JSON.stringify(await quotas.collection.find().toArray());
    expect(stored).not.toContain('jane');
    expect(stored).not.toContain('example.org');
  });
});
