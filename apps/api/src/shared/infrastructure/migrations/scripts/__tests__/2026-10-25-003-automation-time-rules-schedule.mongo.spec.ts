import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { automationTimeRulesSchedule } from '../2026-10-25-003-automation-time-rules-schedule.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const TENANT_A = toBinary('00000000-0000-7000-8000-00000000aaaa');
const TENANT_B = toBinary('00000000-0000-7000-8000-00000000bbbb');
const PRODUCT_1 = '00000000-0000-7000-8000-000000000001';
const PRODUCT_2 = '00000000-0000-7000-8000-000000000002';
const PRODUCT_3 = '00000000-0000-7000-8000-000000000003';
const TASK = 'automations.run-time-rules';
const BY_TIME = { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null };

let sequence = 0;
const rule = (tenantId: Binary, productId: string, enabled: boolean, trigger: Record<string, unknown> = BY_TIME): Row => {
  sequence += 1;
  return { _id: toBinary(`00000000-0000-7000-8000-${String(sequence).padStart(12, '0')}`), tenantId, productId: toBinary(productId), enabled, trigger };
};

/** ADR-0085 §4: a product whose rule by time was enabled before the hourly check existed gets its check, once. */
describe('migration 2026-10-25-003-automation-time-rules-schedule', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await Promise.all(['automation_rules', 'scheduled_tasks'].map((name) => db.collection(name).deleteMany({})));
  });

  const tasks = () => db.collection<Row>('scheduled_tasks').find({ type: TASK }).sort({ 'payload.productId': 1 }).toArray();

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(automationTimeRulesSchedule);
    expect(automationTimeRulesSchedule.target).toBe('organization');
  });

  it('schedules the check, due now, of every product with an enabled rule by time, in its tenant, once per product', async () => {
    await db.collection<Row>('automation_rules').insertMany([
      rule(TENANT_A, PRODUCT_1, true),
      rule(TENANT_A, PRODUCT_1, true),
      rule(TENANT_B, PRODUCT_2, true),
      rule(TENANT_A, PRODUCT_3, false), // the disabled example
      rule(TENANT_A, PRODUCT_3, true, { type: 'EVENT', event: 'TICKET_CREATED' }),
    ]);
    const before = Date.now();
    await automationTimeRulesSchedule.up(db);
    const found = await tasks();
    expect(found.map((task) => [task['tenantId'], task['payload'], task['dedupeKey'], task['status'], task['attempts']])).toEqual([
      [TENANT_A, { productId: PRODUCT_1 }, `${TASK}:${PRODUCT_1}`, 'PENDING', 0],
      [TENANT_B, { productId: PRODUCT_2 }, `${TASK}:${PRODUCT_2}`, 'PENDING', 0],
    ]);
    for (const task of found) expect((task['runAt'] as Date).getTime()).toBeGreaterThanOrEqual(before - 1000);
  });

  it('never adds a second task where one is pending or running, and running again changes nothing', async () => {
    await db.collection<Row>('automation_rules').insertOne(rule(TENANT_A, PRODUCT_1, true));
    const pending = toBinary('00000000-0000-7000-8000-0000000000f1');
    await db.collection<Row>('scheduled_tasks').insertOne({ _id: pending, tenantId: TENANT_A, type: TASK, payload: { productId: PRODUCT_1 }, runAt: new Date(), status: 'RUNNING', dedupeKey: `${TASK}:${PRODUCT_1}`, attempts: 1 });
    await automationTimeRulesSchedule.up(db);
    await automationTimeRulesSchedule.up(db);
    expect((await tasks()).map((task) => task._id)).toEqual([pending]);
  });

  it('runs on a location without rules', async () => {
    await db.collection('automation_rules').drop().catch(() => undefined);
    await expect(automationTimeRulesSchedule.up(db)).resolves.toBeUndefined();
  });
});
