import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AuditEntrySchema, occurredBefore } from '../../../../audit/infrastructure/persistence/audit-entry.schema.js';
import type { AuditEntryDoc } from '../../../../audit/infrastructure/persistence/audit-entry.schema.js';
import { MongoExpiredRecords } from '../mongo-expired-records.js';
import { deliveredBefore, OutboxSchema } from '../outbox.schema.js';
import type { OutboxDoc } from '../outbox.schema.js';
import { toBinary } from '../uuid-binary.js';

const idOf = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
const day = (n: number): Date => new Date(Date.UTC(2027, 0, n));

/** ADR-0191 §6: what only has a period, deleted a batch at a time. */
describe('MongoExpiredRecords', () => {
  let db: TestDatabase;
  let outbox: Model<OutboxDoc>;
  let audit: Model<AuditEntryDoc>;

  beforeAll(async () => {
    db = await openTestDatabase();
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    audit = db.connection.model<AuditEntryDoc>('AuditEntry', AuditEntrySchema);
    await Promise.all([outbox.init(), audit.init()]);
  });
  beforeEach(async () => {
    await Promise.all([outbox.deleteMany({}), audit.deleteMany({})]);
  });
  afterAll(async () => {
    await db.close();
  });

  const event = (n: number, over: Record<string, unknown> = {}, tenant = TEST_TENANT_ID) =>
    outbox.collection.insertOne({ _id: toBinary(idOf(n)), tenantId: toBinary(tenant), status: 'published', occurredAt: day(1), publishedAt: day(n), ...over } as never);
  const entry = (n: number, tenant = TEST_TENANT_ID) => audit.collection.insertOne({ _id: toBinary(idOf(n)), tenantId: toBinary(tenant), occurredAt: day(n) } as never);
  const left = async (model: Model<OutboxDoc> | Model<AuditEntryDoc>): Promise<number[]> => (await model.collection.find({}).sort({ _id: 1 }).toArray()).map(({ _id }) => Number((_id as unknown as { toString(encoding: string): string }).toString('hex').slice(-4)));

  it('deletes the events delivered before a date, the oldest first and never more than it is told', async () => {
    const events = new MongoExpiredRecords(scoped(outbox), deliveredBefore, { publishedAt: 1 });
    for (const n of [3, 1, 2, 5]) await event(n);
    await event(6, { publishedAt: day(1) }, OTHER_TENANT_ID);
    expect(await events.deleteBefore(day(5), 2)).toBe(2);
    expect(await left(outbox)).toEqual([3, 5, 6]);
    expect(await events.deleteBefore(day(5), 2)).toBe(1);
    expect(await events.deleteBefore(day(5), 2)).toBe(0);
    expect(await left(outbox)).toEqual([5, 6]); // delivered that very day, and of another organization
  });

  it('never deletes an event that was not delivered, nor one that still avoids saying something twice (ADR-0075)', async () => {
    const events = new MongoExpiredRecords(scoped(outbox), deliveredBefore, { publishedAt: 1 });
    await event(1, { status: 'pending', publishedAt: null });
    await event(2, { status: 'failed', publishedAt: null });
    await event(3, { status: 'processing', publishedAt: null });
    await event(4, { dedupeKey: 'sla:1' });
    await event(5);
    expect(await events.deleteBefore(day(20), 10)).toBe(1);
    expect(await left(outbox)).toEqual([1, 2, 3, 4]);
  });

  it('deletes the entries of the trail by the date of the fact', async () => {
    const entries = new MongoExpiredRecords(scoped(audit), occurredBefore, { occurredAt: 1 });
    for (const n of [1, 2, 3]) await entry(n);
    await entry(4, OTHER_TENANT_ID);
    expect(await entries.deleteBefore(day(3), 10)).toBe(2);
    expect(await left(audit)).toEqual([3, 4]);
  });

  it('reads only what it deletes, however much is kept', async () => {
    for (let n = 1; n <= 40; n += 1) await Promise.all([event(n), event(100 + n, { publishedAt: day(1), dedupeKey: `sla:${n}` }), entry(n)]);
    const events = new MongoExpiredRecords(scoped(outbox), deliveredBefore, { publishedAt: 1 });
    const entries = new MongoExpiredRecords(scoped(audit), occurredBefore, { occurredAt: 1 });
    expect(await documentsRead(db, 'outbox', () => events.deleteBefore(day(30), 5))).toBeLessThanOrEqual(10);
    expect(await documentsRead(db, 'audit_entries', () => entries.deleteBefore(day(30), 5))).toBeLessThanOrEqual(10);
  });
});
