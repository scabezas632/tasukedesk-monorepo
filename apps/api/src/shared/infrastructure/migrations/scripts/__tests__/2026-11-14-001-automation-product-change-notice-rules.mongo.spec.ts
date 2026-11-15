import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { DEFAULT_MOVE_NOTICE_TEMPLATES, DEFAULT_SPLIT_NOTICE_TEMPLATES } from '../../../../../automations/domain/automation-notice-rules.js';
import { toAggregate } from '../../../../../automations/infrastructure/persistence/automation-rule.mapper.js';
import type { AutomationRuleDoc } from '../../../../../automations/infrastructure/persistence/automation-rule.schema.js';
import { fromBinary, toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { automationProductChangeNoticeRules } from '../2026-11-14-001-automation-product-change-notice-rules.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const TENANT_A = toBinary('00000000-0000-7000-8000-00000000aaaa');
const TENANT_B = toBinary('00000000-0000-7000-8000-00000000bbbb');
const TENANT_C = toBinary('00000000-0000-7000-8000-00000000cccc');
const PRODUCT_1 = '00000000-0000-7000-8000-000000000001';
const PRODUCT_2 = '00000000-0000-7000-8000-000000000002';
/** A product without a notice rule mark: the post-rollout step seeds it whole. */
const PRODUCT_3 = '00000000-0000-7000-8000-000000000003';
const ACK = '00000000-0000-7000-8000-0000000000a1';
const ESC = '00000000-0000-7000-8000-0000000000a2';
const ADMIN_RULE = '00000000-0000-7000-8000-0000000000a3';
const EXAMPLE_RULE = '00000000-0000-7000-8000-0000000000a4';

/** ADR-0095 sections 6 and 10: every product seeded with its notice rules gets «Aviso al mover» and «Aviso al dividir», ON, once. */
describe('migration 2026-11-14-001-automation-product-change-notice-rules', () => {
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
    await Promise.all(['products', 'automation_rules', 'automation_rule_orders', 'automation_notice_rule_seeds', 'scheduled_tasks'].map((name) => db.collection(name).deleteMany({})));
    await db.collection<Row>('products').insertMany([
      { _id: toBinary(PRODUCT_1), tenantId: TENANT_A, name: 'Portal', replySettings: { customerLanguage: 'en' } },
      { _id: toBinary(PRODUCT_2), tenantId: TENANT_B, name: 'Billing' },
      { _id: toBinary(PRODUCT_3), tenantId: TENANT_B, name: 'Unseeded' },
    ]);
    const seededAt = new Date('2026-10-25T12:00:00.000Z');
    await db.collection<Row>('automation_notice_rule_seeds').insertMany([
      { _id: toBinary(PRODUCT_1), tenantId: TENANT_A, acknowledgementRuleId: toBinary(ACK), escalationNoticeRuleId: toBinary(ESC), seededAt },
      { _id: toBinary(PRODUCT_2), tenantId: TENANT_B, acknowledgementRuleId: toBinary('00000000-0000-7000-8000-0000000000b1'), escalationNoticeRuleId: toBinary('00000000-0000-7000-8000-0000000000b2'), seededAt },
    ]);
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 5, ruleIds: [toBinary(ACK), toBinary(ESC), toBinary(ADMIN_RULE), toBinary(EXAMPLE_RULE)] });
  });

  const rulesOf = (productId: string) => db.collection<Row>('automation_rules').find({ productId: toBinary(productId) }).toArray();
  const ruleNamed = async (productId: string, name: string) => (await rulesOf(productId)).find((rule) => rule['name'] === name);
  const orderOf = (productId: string) => db.collection<Row>('automation_rule_orders').findOne({ _id: toBinary(productId) });
  const idsOf = (order: Row | null) => ((order?.['ruleIds'] ?? []) as Binary[]).map((id) => fromBinary(id));
  const markOf = (productId: string) => db.collection<Row>('automation_notice_rule_seeds').findOne({ _id: toBinary(productId) });

  it('is registered for every organization location, after the notice rules of ADR-0085', () => {
    expect(MIGRATIONS).toContain(automationProductChangeNoticeRules);
    expect(automationProductChangeNoticeRules.target).toBe('organization');
    const ids = MIGRATIONS.map((migration) => migration.id);
    expect(ids.indexOf(automationProductChangeNoticeRules.id)).toBeGreaterThan(ids.indexOf('2026-10-25-004-automation-notice-rules'));
  });

  it('gives a seeded product both rules ON, plain enabled, with the suggested texts in its language, right after its escalation notice, and marks them', async () => {
    await automationProductChangeNoticeRules.up(db);

    const move = await ruleNamed(PRODUCT_1, 'Aviso al mover');
    const split = await ruleNamed(PRODUCT_1, 'Aviso al dividir');
    expect(move).toMatchObject({
      tenantId: TENANT_A,
      version: 1,
      enabled: true,
      trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_MOVE' },
      conditions: { all: [], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_MOVE_NOTICE_TEMPLATES.en }],
      stopProcessing: false,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    expect(move).not.toHaveProperty('activation'); // no earlier notice to stand for: nothing waits for the rolling update
    expect(split).toMatchObject({ enabled: true, trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT' }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_SPLIT_NOTICE_TEMPLATES.en }] });
    expect(toAggregate(move as unknown as AutomationRuleDoc).enabled).toBe(true);
    const order = await orderOf(PRODUCT_1);
    expect(order?.['version']).toBe(6);
    expect(idsOf(order)).toEqual([ACK, ESC, fromBinary(move?._id as Binary), fromBinary(split?._id as Binary), ADMIN_RULE, EXAMPLE_RULE]);
    expect(await markOf(PRODUCT_1)).toMatchObject({ acknowledgementRuleId: toBinary(ACK), moveNoticeRuleId: move?._id, splitNoticeRuleId: split?._id, productChangeSeededAt: expect.any(Date) });
  });

  it('writes the Spanish texts for a product without reply settings, and a list of their own for a product that had none', async () => {
    await automationProductChangeNoticeRules.up(db);
    expect(await ruleNamed(PRODUCT_2, 'Aviso al mover')).toMatchObject({ tenantId: TENANT_B, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_MOVE_NOTICE_TEMPLATES.es }] });
    expect(await ruleNamed(PRODUCT_2, 'Aviso al dividir')).toMatchObject({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_SPLIT_NOTICE_TEMPLATES.es }] });
    expect(idsOf(await orderOf(PRODUCT_2))).toHaveLength(2);
  });

  it('leaves a product without a finished mark to the post-rollout step, which seeds it whole', async () => {
    await automationProductChangeNoticeRules.up(db);
    expect(await rulesOf(PRODUCT_3)).toEqual([]);
    expect(await markOf(PRODUCT_3)).toBeNull();
  });

  it('runs again without duplicating them, and never brings back one an admin deleted', async () => {
    await automationProductChangeNoticeRules.up(db);
    await automationProductChangeNoticeRules.up(db);
    expect(await rulesOf(PRODUCT_1)).toHaveLength(2);
    expect((await orderOf(PRODUCT_1))?.['version']).toBe(6);

    const move = await ruleNamed(PRODUCT_1, 'Aviso al mover');
    await db.collection<Row>('automation_rules').deleteOne({ _id: move?._id as Binary });
    await db.collection<{ _id: Binary; version: number; ruleIds: Binary[] }>('automation_rule_orders').updateOne({ _id: toBinary(PRODUCT_1) }, { $pull: { ruleIds: move?._id as Binary }, $inc: { version: 1 } });
    await automationProductChangeNoticeRules.up(db);
    expect((await rulesOf(PRODUCT_1)).map((rule) => rule['name'])).toEqual(['Aviso al dividir']);
  });

  it('leaves alone a product the handler or the post-rollout step already gave them', async () => {
    await db.collection('automation_notice_rule_seeds').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { moveNoticeRuleId: toBinary(ADMIN_RULE), splitNoticeRuleId: toBinary(EXAMPLE_RULE), productChangeSeededAt: new Date() } });
    await automationProductChangeNoticeRules.up(db);
    expect(await rulesOf(PRODUCT_1)).toEqual([]);
    expect((await orderOf(PRODUCT_1))?.['version']).toBe(5);
  });

  it('finishes a product a run that died left half way, with the same rules', async () => {
    const moveNoticeRuleId = toBinary('00000000-0000-7000-8000-0000000000e1');
    const splitNoticeRuleId = toBinary('00000000-0000-7000-8000-0000000000e2');
    await db.collection('automation_notice_rule_seeds').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { moveNoticeRuleId, splitNoticeRuleId, productChangeSeededAt: null } });
    await db.collection<Row>('automation_rules').insertOne({ _id: moveNoticeRuleId, version: 1, tenantId: TENANT_A, productId: toBinary(PRODUCT_1), name: 'Aviso al mover', enabled: true });
    await automationProductChangeNoticeRules.up(db);
    expect((await rulesOf(PRODUCT_1)).map((row) => fromBinary(row._id)).sort()).toEqual([fromBinary(moveNoticeRuleId), fromBinary(splitNoticeRuleId)]);
    expect(idsOf(await orderOf(PRODUCT_1))).toEqual([ACK, ESC, fromBinary(moveNoticeRuleId), fromBinary(splitNoticeRuleId), ADMIN_RULE, EXAMPLE_RULE]);
    expect(await markOf(PRODUCT_1)).toMatchObject({ productChangeSeededAt: expect.any(Date) });
  });

  it('puts them first for a product whose list holds neither earlier notice rule', async () => {
    await db.collection('automation_rule_orders').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { ruleIds: [toBinary(ADMIN_RULE)] } });
    await automationProductChangeNoticeRules.up(db);
    const mark = await markOf(PRODUCT_1);
    expect(idsOf(await orderOf(PRODUCT_1))).toEqual([fromBinary(mark?.['moveNoticeRuleId'] as Binary), fromBinary(mark?.['splitNoticeRuleId'] as Binary), ADMIN_RULE]);
  });

  it('schedules the post-rollout step once per organization of the location, one without products included', async () => {
    await automationProductChangeNoticeRules.up(db, { tenantIds: [TENANT_A, TENANT_C] });
    await automationProductChangeNoticeRules.up(db, { tenantIds: [TENANT_A, TENANT_C] });
    const tasks = await db.collection<Row>('scheduled_tasks').find({ type: 'automations.finish-notice-rule-rollout' }).toArray();
    expect(tasks.map((task) => fromBinary(task['tenantId'] as Binary)).sort()).toEqual([fromBinary(TENANT_A), fromBinary(TENANT_B), fromBinary(TENANT_C)].sort());
    for (const task of tasks) expect(task).toMatchObject({ payload: {}, status: 'PENDING', attempts: 0, dedupeKey: 'automations.finish-notice-rule-rollout' });
  });

  it('runs on a location without products', async () => {
    await db.collection('products').drop().catch(() => undefined);
    await expect(automationProductChangeNoticeRules.up(db)).resolves.toBeUndefined();
  });
});
