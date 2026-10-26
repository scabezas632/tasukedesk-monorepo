import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../../../../kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../../../../kernel/escalation-notice-template.js';
import { fromBinary, toBinary } from '../../../persistence/uuid-binary.js';
import type { Binary } from '../../../persistence/uuid-binary.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { automationNoticeRules } from '../2026-10-25-004-automation-notice-rules.js';
import { toAggregate } from '../../../../../automations/infrastructure/persistence/automation-rule.mapper.js';
import type { AutomationRuleDoc } from '../../../../../automations/infrastructure/persistence/automation-rule.schema.js';

interface Row {
  _id: Binary;
  [field: string]: unknown;
}

const TENANT_A = toBinary('00000000-0000-7000-8000-00000000aaaa');
const TENANT_B = toBinary('00000000-0000-7000-8000-00000000bbbb');
/** An organization of the location without any product at migration time. */
const TENANT_C = toBinary('00000000-0000-7000-8000-00000000cccc');
const PRODUCT_1 = '00000000-0000-7000-8000-000000000001';
const PRODUCT_2 = '00000000-0000-7000-8000-000000000002';
const EXAMPLE_RULE = '00000000-0000-7000-8000-0000000000a1';
const ADMIN_RULE = '00000000-0000-7000-8000-0000000000a2';

/** ADR-0085 §9: every product that exists gets its acknowledgement and escalation notice as pre-created rules, first, as configured, once. */
describe('migration 2026-10-25-004-automation-notice-rules', () => {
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
      {
        _id: toBinary(PRODUCT_1),
        tenantId: TENANT_A,
        name: 'Portal',
        replySettings: { customerLanguage: 'en' },
        acknowledgement: { enabled: true, template: 'Got it: {{ticket.number}} {{ticket.subject}}' },
        escalationNotice: { enabled: false, template: 'Hi {{contact.firstName}}, {{ticket.number}} was escalated' },
      },
      { _id: toBinary(PRODUCT_2), tenantId: TENANT_B, name: 'Billing' }, // never configured: no replySettings, no notices
    ]);
  });

  const rulesOf = (productId: string) => db.collection<Row>('automation_rules').find({ productId: toBinary(productId) }).toArray();
  const ruleNamed = async (productId: string, name: string) => (await rulesOf(productId)).find((rule) => rule['name'] === name);
  const orderOf = (productId: string) => db.collection<Row>('automation_rule_orders').findOne({ _id: toBinary(productId) });
  const idsOf = (order: Row | null) => ((order?.['ruleIds'] ?? []) as Binary[]).map((id) => fromBinary(id));

  it('is registered for every organization location, after the example', () => {
    expect(MIGRATIONS).toContain(automationNoticeRules);
    expect(automationNoticeRules.target).toBe('organization');
    expect(MIGRATIONS.map((migration) => migration.id).indexOf(automationNoticeRules.id)).toBeGreaterThan(MIGRATIONS.map((migration) => migration.id).indexOf('2026-10-25-002-automation-auto-close-example'));
  });

  it('turns the notices a product configured into rules with its switch and text, in its tenant, and marks it', async () => {
    await automationNoticeRules.up(db);

    const acknowledgement = await ruleNamed(PRODUCT_1, 'Acuse de recibo');
    const escalationNotice = await ruleNamed(PRODUCT_1, 'Aviso al derivar');
    // ADR-0085 §9, rolling update: a notice that was on is stored pending activation: v0.5.0 reads `enabled` alone and never runs it (its old handler
    // still sends the acknowledgement), this release reads it as enabled; the post-rollout step makes it plain enabled.
    expect(acknowledgement).toMatchObject({
      tenantId: TENANT_A,
      version: 1,
      enabled: false,
      activation: 'PENDING',
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Got it: {{ticket.number}} {{ticket.subject}}' }],
      stopProcessing: false,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
    expect(escalationNotice).toMatchObject({
      tenantId: TENANT_A,
      version: 1,
      enabled: false,
      trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' },
      conditions: { all: [], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hi {{contact.firstName}}, {{ticket.number}} was escalated' }],
      stopProcessing: false,
    });
    expect(toAggregate(acknowledgement as unknown as AutomationRuleDoc).enabled).toBe(true);
    expect(escalationNotice).not.toHaveProperty('activation');
    expect(toAggregate(escalationNotice as unknown as AutomationRuleDoc).enabled).toBe(false);
    expect(await orderOf(PRODUCT_1)).toMatchObject({ tenantId: TENANT_A, version: 1, ruleIds: [acknowledgement?._id, escalationNotice?._id] });
    expect(await db.collection<Row>('automation_notice_rule_seeds').findOne({ _id: toBinary(PRODUCT_1) })).toMatchObject({
      tenantId: TENANT_A,
      acknowledgementRuleId: acknowledgement?._id,
      escalationNoticeRuleId: escalationNotice?._id,
      seededAt: expect.any(Date),
    });
  });

  it('gives a product that never configured them (both off by default) disabled rules with the suggested texts, in Spanish without reply settings', async () => {
    await automationNoticeRules.up(db);
    expect(await ruleNamed(PRODUCT_2, 'Acuse de recibo')).toMatchObject({ tenantId: TENANT_B, enabled: false, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES.es }] });
    expect(await ruleNamed(PRODUCT_2, 'Aviso al derivar')).toMatchObject({ tenantId: TENANT_B, enabled: false, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ESCALATION_NOTICE_TEMPLATES.es }] });
  });

  it('keeps disabled, with the suggested text in the customer\'s language, a notice switched on without a template, and keeps the text of one switched off', async () => {
    await db.collection('products').updateOne({ _id: toBinary(PRODUCT_1) }, { $set: { acknowledgement: { enabled: true, template: null }, escalationNotice: { enabled: false, template: null } } });
    await automationNoticeRules.up(db);
    expect(await ruleNamed(PRODUCT_1, 'Acuse de recibo')).toMatchObject({ enabled: false, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES.en }] });
    expect(await ruleNamed(PRODUCT_1, 'Aviso al derivar')).toMatchObject({ enabled: false, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ESCALATION_NOTICE_TEMPLATES.en }] });
  });

  it('puts them FIRST in the list a product already has, before an earlier «stop», a new version of it', async () => {
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 3, ruleIds: [toBinary(ADMIN_RULE), toBinary(EXAMPLE_RULE)] });
    await automationNoticeRules.up(db);
    const order = await orderOf(PRODUCT_1);
    expect(order?.['version']).toBe(4);
    const acknowledgement = await ruleNamed(PRODUCT_1, 'Acuse de recibo');
    const escalationNotice = await ruleNamed(PRODUCT_1, 'Aviso al derivar');
    expect(idsOf(order)).toEqual([fromBinary(acknowledgement?._id as Binary), fromBinary(escalationNotice?._id as Binary), ADMIN_RULE, EXAMPLE_RULE]);
  });

  it('runs again without duplicating them, and never brings back one an admin deleted', async () => {
    await automationNoticeRules.up(db);
    await automationNoticeRules.up(db);
    expect(await rulesOf(PRODUCT_1)).toHaveLength(2);
    expect((await orderOf(PRODUCT_1))?.['version']).toBe(1);

    const acknowledgement = await ruleNamed(PRODUCT_1, 'Acuse de recibo');
    await db.collection<Row>('automation_rules').deleteOne({ _id: acknowledgement?._id as Binary });
    await db.collection<{ _id: Binary; version: number; ruleIds: Binary[] }>('automation_rule_orders').updateOne({ _id: toBinary(PRODUCT_1) }, { $pull: { ruleIds: acknowledgement?._id as Binary }, $inc: { version: 1 } });
    await automationNoticeRules.up(db);
    expect((await rulesOf(PRODUCT_1)).map((rule) => rule['name'])).toEqual(['Aviso al derivar']);
    expect(idsOf(await orderOf(PRODUCT_1))).toHaveLength(1);
  });

  it('leaves alone a product the handler of its creation already seeded', async () => {
    await db.collection<Row>('automation_notice_rule_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, acknowledgementRuleId: toBinary(ADMIN_RULE), escalationNoticeRuleId: toBinary(EXAMPLE_RULE), seededAt: new Date() });
    await automationNoticeRules.up(db);
    expect(await rulesOf(PRODUCT_1)).toEqual([]);
    expect(await orderOf(PRODUCT_1)).toBeNull();
  });

  it('finishes a product a run that died left half way, with the same rules, the acknowledgement first and then the escalation notice', async () => {
    // What a run that died between its writes leaves: the mark without `seededAt`, the first rule upserted, the list not touched yet.
    const acknowledgementRuleId = toBinary('00000000-0000-7000-8000-0000000000e1');
    const escalationNoticeRuleId = toBinary('00000000-0000-7000-8000-0000000000e2');
    await db.collection<Row>('automation_notice_rule_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, acknowledgementRuleId, escalationNoticeRuleId, seededAt: null });
    await db.collection<Row>('automation_rules').insertOne({ _id: acknowledgementRuleId, version: 1, tenantId: TENANT_A, productId: toBinary(PRODUCT_1), name: 'Acuse de recibo', enabled: false });
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 2, ruleIds: [toBinary(ADMIN_RULE)] });
    await automationNoticeRules.up(db);
    expect((await rulesOf(PRODUCT_1)).map((row) => fromBinary(row._id)).sort()).toEqual([fromBinary(acknowledgementRuleId), fromBinary(escalationNoticeRuleId)]);
    expect(idsOf(await orderOf(PRODUCT_1))).toEqual([fromBinary(acknowledgementRuleId), fromBinary(escalationNoticeRuleId), ADMIN_RULE]);
    expect(await db.collection<Row>('automation_notice_rule_seeds').findOne({ _id: toBinary(PRODUCT_1) })).toMatchObject({ seededAt: expect.any(Date) });
  });

  it('finishes a product whose list a run that died already changed without a new version of it', async () => {
    // The run died after its list update, before `seededAt`: the list already holds both rules first.
    const acknowledgementRuleId = toBinary('00000000-0000-7000-8000-0000000000e1');
    const escalationNoticeRuleId = toBinary('00000000-0000-7000-8000-0000000000e2');
    await db.collection<Row>('automation_notice_rule_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, acknowledgementRuleId, escalationNoticeRuleId, seededAt: null });
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 3, ruleIds: [acknowledgementRuleId, escalationNoticeRuleId, toBinary(ADMIN_RULE)] });
    await automationNoticeRules.up(db);
    const order = await orderOf(PRODUCT_1);
    expect(order?.['version']).toBe(3);
    expect(idsOf(order)).toEqual([fromBinary(acknowledgementRuleId), fromBinary(escalationNoticeRuleId), ADMIN_RULE]);
  });

  it('keeps the documented order even when the list holds only the escalation notice', async () => {
    const acknowledgementRuleId = toBinary('00000000-0000-7000-8000-0000000000e1');
    const escalationNoticeRuleId = toBinary('00000000-0000-7000-8000-0000000000e2');
    await db.collection<Row>('automation_notice_rule_seeds').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, acknowledgementRuleId, escalationNoticeRuleId, seededAt: null });
    await db.collection<Row>('automation_rule_orders').insertOne({ _id: toBinary(PRODUCT_1), tenantId: TENANT_A, version: 2, ruleIds: [toBinary(ADMIN_RULE), escalationNoticeRuleId] });
    await automationNoticeRules.up(db);
    expect(idsOf(await orderOf(PRODUCT_1))).toEqual([fromBinary(acknowledgementRuleId), fromBinary(escalationNoticeRuleId), ADMIN_RULE]);
  });

  it('schedules the post-rollout step once per organization of the location, an hour later, and never a second one', async () => {
    const before = Date.now();
    await automationNoticeRules.up(db);
    const after = Date.now();
    await automationNoticeRules.up(db);
    const tasks = await db.collection<Row>('scheduled_tasks').find({ type: 'automations.finish-notice-rule-rollout' }).toArray();
    expect(tasks.map((task) => fromBinary(task['tenantId'] as Binary)).sort()).toEqual([fromBinary(TENANT_A), fromBinary(TENANT_B)].sort());
    for (const task of tasks) {
      expect(task).toMatchObject({ payload: {}, status: 'PENDING', attempts: 0, dedupeKey: 'automations.finish-notice-rule-rollout' });
      const runAt = (task['runAt'] as Date).getTime();
      expect(runAt).toBeGreaterThanOrEqual(before + 3_600_000);
      expect(runAt).toBeLessThanOrEqual(after + 3_600_000);
    }
  });

  it('schedules the post-rollout step for every organization of the location, one without products included, so its first product still gets caught up', async () => {
    await automationNoticeRules.up(db, { tenantIds: [TENANT_A, TENANT_B, TENANT_C] });
    const tasks = await db.collection<Row>('scheduled_tasks').find({ type: 'automations.finish-notice-rule-rollout' }).toArray();
    expect(tasks.map((task) => fromBinary(task['tenantId'] as Binary)).sort()).toEqual([fromBinary(TENANT_A), fromBinary(TENANT_B), fromBinary(TENANT_C)].sort());
  });

  describe('a concurrent schedule of the step (the partial unique index of the scheduler on tenantId and dedupeKey)', () => {
    const competitor = (tenantId: Binary) => ({ _id: toBinary('00000000-0000-7000-8000-0000000000f9'), tenantId, type: 'automations.finish-notice-rule-rollout', dedupeKey: 'automations.finish-notice-rule-rollout', status: 'PENDING', payload: {} });
    /** The location, with the step's upsert replaced by what a concurrent writer makes the server answer: the real error of `duplicate`. */
    const racing = (duplicate: (tasks: ReturnType<MigrationDb['collection']>) => Promise<unknown>): MigrationDb =>
      new Proxy(db, {
        get(target, property, receiver) {
          if (property !== 'collection') return Reflect.get(target, property, receiver) as unknown;
          return (name: string) => {
            const collection = target.collection(name);
            if (name !== 'scheduled_tasks') return collection;
            return new Proxy(collection, { get: (inner, key, innerReceiver) => (key === 'updateOne' ? () => duplicate(collection) : (Reflect.get(inner, key, innerReceiver) as unknown)) });
          };
        },
      });

    beforeEach(async () => {
      await db.collection('scheduled_tasks').createIndex({ tenantId: 1, dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $exists: true } } });
      await db.collection('products').deleteMany({ _id: toBinary(PRODUCT_2) });
    });

    it('counts a concurrent insert of the same step as scheduled', async () => {
      const location = racing(async (tasks) => {
        await tasks.insertOne(competitor(TENANT_A) as never);
        return tasks.insertOne({ ...competitor(TENANT_A), _id: toBinary('00000000-0000-7000-8000-0000000000fa') } as never);
      });
      await expect(automationNoticeRules.up(location, { tenantIds: [TENANT_A] })).resolves.toBeUndefined();
      expect(await db.collection('scheduled_tasks').countDocuments({ tenantId: TENANT_A, type: 'automations.finish-notice-rule-rollout' })).toBe(1);
    });

    it('throws a duplicate key on any other index: never taken as scheduled', async () => {
      const location = racing(async (tasks) => {
        await tasks.insertOne({ ...competitor(TENANT_A), dedupeKey: 'other' } as never);
        return tasks.insertOne({ ...competitor(TENANT_A), dedupeKey: 'another' } as never);
      });
      await expect(automationNoticeRules.up(location, { tenantIds: [TENANT_A] })).rejects.toMatchObject({ code: 11000 });
    });
  });

  it('runs on a location without products', async () => {
    await db.collection('products').drop().catch(() => undefined);
    await expect(automationNoticeRules.up(db)).resolves.toBeUndefined();
  });
});
