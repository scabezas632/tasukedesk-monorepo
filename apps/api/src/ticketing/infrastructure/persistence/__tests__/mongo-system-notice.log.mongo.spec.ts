import { createHash, randomBytes } from 'node:crypto';
import type { Model } from 'mongoose';
import { createKeyedHasher } from '../../../../shared/infrastructure/secrets/keyed-hasher.js';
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
  const hasher = createKeyedHasher({ keyring: { activeKeyId: 'k1', keys: [{ id: 'k1', key: randomBytes(32) }] } });
  systemNoticeQuotaContract(async (options) => {
    await quotas.deleteMany({});
    return new MongoSystemNoticeQuota(scoped(quotas), hasher, options);
  });

  const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
  const NOTICE = '00000000-0000-7000-8000-0000000000f1';
  const reserve = (quota: MongoSystemNoticeQuota, at = new Date('2026-10-12T12:00:00.000Z')) => quota.reserve({ productId: PRODUCT, kind: 'ACKNOWLEDGEMENT', recipient: 'jane@example.org', noticeId: NOTICE, at });

  it('makes a notice unique per ticket, kind and window (ADR-0053 §5), and keeps no index of a notice per ticket and kind alone', async () => {
    const keys = (await notices.collection.indexes()).filter((index) => index.unique === true).map((index) => JSON.stringify(index.key));
    expect(keys).toContain('{"tenantId":1,"ticketId":1,"kind":1,"windowKey":1}');
    expect(keys).not.toContain('{"tenantId":1,"ticketId":1,"kind":1}');
  });

  it('reads an automation notice stored before records named their rule as naming none, so its run\'s rule stands for it', async () => {
    const log = new MongoSystemNoticeLog(scoped(notices));
    const ticketId = '00000000-0000-7000-8000-0000000009a1';
    const key = '00000000-0000-7000-8000-0000000009a2';
    const opened = await log.open({ id: '00000000-0000-7000-8000-0000000009a3', ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: new Date('2026-10-24T12:00:00.000Z'), windowKey: key, ruleId: '00000000-0000-7000-8000-0000000009a4' });
    await notices.collection.updateOne({ windowKey: key }, { $unset: { ruleId: '' } });
    expect(await log.open({ id: '00000000-0000-7000-8000-0000000009a5', ticketId, kind: 'AUTOMATION_NOTICE', productId: PRODUCT, at: new Date(), windowKey: key })).toEqual({ ...opened, ruleId: null });
  });

  it('keeps no recoverable address: a keyed hash, never the address nor its bare SHA-256 (a dictionary would reverse it)', async () => {
    await quotas.deleteMany({});
    expect(await reserve(new MongoSystemNoticeQuota(scoped(quotas), hasher, { limit: 3, windowMs: 86_400_000 }))).toBe('RESERVED');
    const stored = JSON.stringify(await quotas.collection.find().toArray());
    expect(stored).not.toMatch(/jane|example\.org/);
    for (const input of ['jane@example.org', `${PRODUCT}:ACKNOWLEDGEMENT:jane@example.org`]) expect(stored).not.toContain(createHash('sha256').update(input).digest('hex'));
  });

  it('forgets a recipient a window after its last notice (TTL), so the collection does not grow', async () => {
    await quotas.deleteMany({});
    await reserve(new MongoSystemNoticeQuota(scoped(quotas), hasher, { limit: 3, windowMs: 86_400_000 }));
    expect((await quotas.collection.findOne({}))?.['expiresAt']).toEqual(new Date('2026-10-13T12:00:00.000Z'));
    expect((await quotas.collection.indexes()).some((index) => JSON.stringify(index.key) === '{"expiresAt":1}' && index.expireAfterSeconds === 0)).toBe(true);
  });

  it('reserves nothing without a sealing key, and writes nothing', async () => {
    await quotas.deleteMany({});
    expect(await reserve(new MongoSystemNoticeQuota(scoped(quotas), createKeyedHasher({ keyring: undefined }), { limit: 3, windowMs: 86_400_000 }))).toBe('UNAVAILABLE');
    expect(await quotas.countDocuments()).toBe(0);
  });
});
