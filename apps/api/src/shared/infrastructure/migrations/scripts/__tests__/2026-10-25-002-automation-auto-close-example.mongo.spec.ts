import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { fromBinary, toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { automationAutoCloseExample } from '../2026-10-25-002-automation-auto-close-example.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const TENANT_A = toBinary('00000000-0000-7000-8000-00000000aaaa');
const TENANT_B = toBinary('00000000-0000-7000-8000-00000000bbbb');
const PRODUCT_1 = '00000000-0000-7000-8000-000000000001';
const PRODUCT_2 = '00000000-0000-7000-8000-000000000002';
const ADMIN_RULE = '00000000-0000-7000-8000-0000000000a1';

/** ADR-0085 §8: every product that exists gets the disabled auto-close example once, and never again after an admin deleted it. */
describe('migration 2026-10-25-002-automation-auto-close-example', () => {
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
    await Promise.all(['products', 'automation_rules', 'automation_rule_orders', 'automation_example_seeds'].map((name) => db.collection(name).deleteMany({})));
    await db.collection<Row>('products').insertMany([
      { _id: toBinary(PRODUCT_1), tenantId: TENANT_A, name: 'Portal' },
      { _id: toBinary(PRODUCT_2), tenantId: TENANT_B, name: 'Billing' },
    ]);
  });

  const rulesOf = (productId: string) => db.collection<Row>('automation_rules').find({ productId: toBinary(productId) }).toArray();
  const orderOf = (productId: string) => db.collection<Row>('automation_rule_orders').findOne({ _id: toBinary(productId) });

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(automationAutoCloseExample);
    expect(automationAutoCloseExample.target).toBe('organization');
  });

  it('gives every product the disabled example, in its tenant, as the only rule of a new list, and marks it', async () => {
    await automationAutoCloseExample.up(db);
    const [rule] = await rulesOf(PRODUCT_1);
    expect(rule).toMatchObject({
      tenantId: TENANT_A,
      version: 1,
      name: 'Cerrar los resueltos tras 4 días',
      enabled: false,
      trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } },
      conditions: { all: [], any: [] },
      actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
      stopProcessing: false,
    });
    expect(await orderOf(PRODUCT_1)).toMatchObject({ tenantId: TENANT_A, version: 1, ruleIds: [rule?._id] });
    expect(await db.collection<Row>('automation_example_seeds').findOne({ _id: toBinary(PRODUCT_1) })).toMatchObject({ tenantId: TENANT_A, ruleId: rule?._id, seededAt: expect.any(Date) });
    expect((await rulesOf(PRODUCT_2)).map((row) => row['tenantId'])).toEqual([TENANT_B]);
  });

  it('puts it last in the list a product already has, a new version of it', async () => {
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 3, ruleIds: [toBinary(ADMIN_RULE)] });
    await automationAutoCloseExample.up(db);
    const [rule] = await rulesOf(PRODUCT_1);
    const order = await orderOf(PRODUCT_1);
    expect(order?.['version']).toBe(4);
    expect((order?.['ruleIds'] as Binary[]).map((id) => fromBinary(id))).toEqual([ADMIN_RULE, fromBinary(rule?._id as Binary)]);
  });

  it('runs again without a second example, and never brings back one an admin deleted', async () => {
    await automationAutoCloseExample.up(db);
    await automationAutoCloseExample.up(db);
    expect(await rulesOf(PRODUCT_1)).toHaveLength(1);
    expect((await orderOf(PRODUCT_1))?.['version']).toBe(1);

    const [rule] = await rulesOf(PRODUCT_1);
    await db.collection<Row>('automation_rules').deleteOne({ _id: rule?._id as Binary });
    await db.collection('automation_rule_orders').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { ruleIds: [] }, $inc: { version: 1 } });
    await automationAutoCloseExample.up(db);
    expect(await rulesOf(PRODUCT_1)).toEqual([]);
  });

  it('finishes a product a run that died left half way, with the same rule', async () => {
    const ruleId = toBinary('00000000-0000-7000-8000-0000000000e1');
    await db.collection<Row>('automation_example_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, ruleId, seededAt: null });
    await automationAutoCloseExample.up(db);
    expect((await rulesOf(PRODUCT_1)).map((row) => fromBinary(row._id))).toEqual([fromBinary(ruleId)]);
    expect(await orderOf(PRODUCT_1)).toMatchObject({ ruleIds: [ruleId] });
  });

  it('runs on a location without products', async () => {
    await db.collection('products').drop().catch(() => undefined);
    await expect(automationAutoCloseExample.up(db)).resolves.toBeUndefined();
  });
});
