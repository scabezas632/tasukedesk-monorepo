import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { AttachmentSchema } from '../../persistence/attachment.schema.js';
import type { AttachmentDoc } from '../../persistence/attachment.schema.js';
import { HELD_ATTACHMENTS, HELD_BY_SCAN, MongoHeldAttachments, registerHeldAttachmentsGauge } from '../mongo-held-attachments.gauge.js';

describe('the gauge of the files the antivirus holds (ADR-0193 §7)', () => {
  let db: TestDatabase;
  let model: Model<AttachmentDoc>;
  const clock = new FakeClock(new Date('2027-01-01T10:00:00.000Z'));

  beforeAll(async () => {
    db = await openTestDatabase();
    model = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await model.init();
    // Only the fields the gauge reads.
    const rows = (tenantId: string, scanStatus: string, count: number, state = 'LINKED') => Array.from({ length: count }, () => ({ tenantId, scanStatus, state }));
    // The retention took the last one while it was held: nobody will ever scan it.
    await db.connection
      .collection(model.collection.name)
      .insertMany([...rows('t1', 'PENDING', 2), ...rows('t2', 'PENDING', 1), ...rows('t1', 'CLEAN', 40), ...rows('t1', 'NOT_SCANNED', 40), ...rows('t1', 'PENDING', 1, 'EXPIRED')]);
  });
  afterAll(async () => {
    await db.close();
  });

  const registered = (locations: readonly string[], at: (location: string) => Promise<Model<AttachmentDoc>>, logger = new FakeAppLogger()) => {
    const metrics = new FakeMetrics();
    registerHeldAttachmentsGauge(metrics, new MongoHeldAttachments(() => Promise.resolve(locations), at, logger), clock);
    return metrics;
  };

  it('counts the held files of every organization in every location, without naming one nor counting an expired one', async () => {
    expect(await registered(['a', 'b'], () => Promise.resolve(model)).read(HELD_ATTACHMENTS)).toEqual([{ value: 6, labels: {} }]);
  });

  it('leaves out a location that cannot be read, and logs it', async () => {
    const logger = new FakeAppLogger();
    const metrics = registered(['a', 'broken'], (location) => (location === 'a' ? Promise.resolve(model) : Promise.reject(new Error('no connection'))), logger);
    expect(await metrics.read(HELD_ATTACHMENTS)).toEqual([{ value: 3, labels: {} }]);
    expect(logger.warnings).toHaveLength(1);
  });

  it('reads the held files only, through their index', async () => {
    const { executionStats } = (await model.collection.find(HELD_BY_SCAN).explain('executionStats')) as { executionStats: { totalDocsExamined: number; totalKeysExamined: number } };
    expect(executionStats.totalDocsExamined).toBe(4);
    expect(executionStats.totalKeysExamined).toBeLessThanOrEqual(5);
  });
});
