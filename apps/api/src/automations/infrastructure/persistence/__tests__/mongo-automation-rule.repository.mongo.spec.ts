import { automationsEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { contextOfCurrentTenant, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { AutomationRule } from '../../../domain/automation-rule.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { AutomationRuleOrderSchema, AutomationRuleSchema } from '../automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleOrderDoc } from '../automation-rule.schema.js';
import { MongoAutomationRuleOrderRepository, MongoAutomationRuleRepository, MongoPendingAutomationRules } from '../mongo-automation-rule.repository.js';
import { automationRuleRepositoryContract } from './automation-rule.repository.contract.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ID = '00000000-0000-7000-8000-0000000000c1';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));

describe('MongoAutomationRuleRepository and MongoAutomationRuleOrderRepository', () => {
  let db: TestDatabase;
  let rules: Model<AutomationRuleDoc>;
  let orders: Model<AutomationRuleOrderDoc>;
  let outbox: Model<OutboxDoc>;
  let ruleRepository: MongoAutomationRuleRepository;
  let orderRepository: MongoAutomationRuleOrderRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    rules = db.connection.model<AutomationRuleDoc>('AutomationRule', AutomationRuleSchema);
    orders = db.connection.model<AutomationRuleOrderDoc>('AutomationRuleOrder', AutomationRuleOrderSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([rules.init(), orders.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(automationsEventSchemas)) schemas.register(type, schema); // the real contracts
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    ruleRepository = new MongoAutomationRuleRepository(scoped(rules), writer);
    orderRepository = new MongoAutomationRuleOrderRepository(scoped(orders), writer);
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([rules.deleteMany({}), orders.deleteMany({}), outbox.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  automationRuleRepositoryContract(() => Promise.resolve({ rules: ruleRepository, orders: orderRepository, reset, events }));

  it('stores every id of a rule as a BSON UUID, never as text, and indexes the rules of a product after the tenant', async () => {
    await reset();
    const created = expectOk(
      AutomationRule.create(
        {
          productId: PRODUCT,
          enabled: true,
          name: 'Ids',
          trigger: { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: ID } },
          conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: ID }], any: [] },
          actions: [{ type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ID] }, text: 'x' }, { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: ID } }],
          stopProcessing: false,
        },
        contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })),
      ),
    );
    expectOk(await ruleRepository.save(created));
    const doc = (await rules.collection.findOne({})) as unknown as {
      trigger: { status: { statusId: unknown } };
      conditions: { all: { value: unknown }[] };
      actions: [{ recipients: { agentIds: unknown[] } }, { note: { quickReplyId: unknown } }];
    };
    for (const stored of [doc.trigger.status.statusId, doc.conditions.all[0]?.value, doc.actions[0].recipients.agentIds[0], doc.actions[1].note.quickReplyId]) {
      expect(stored).toBeInstanceOf(mongo.Binary);
      expect((stored as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
    }
    const indexes = await rules.collection.indexes();
    expect(indexes.map((index) => Object.keys(index.key).join(','))).toContain('tenantId,productId,_id');
  });

  /**
   * ADR-0085 §9, rolling update: a migrated notice rule that was on is stored disabled and `activation: 'PENDING'`, which the previous release (v0.5.0) reads
   * as disabled and never runs (its old handlers still send that notice), while this release reads it as enabled. The post-rollout step makes it plain enabled.
   */
  describe('a rule pending activation', () => {
    const pendingRule = async (): Promise<string> => {
      await reset();
      const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: false, name: 'Acuse de recibo', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' }], stopProcessing: false }, ctx()));
      expectOk(await ruleRepository.save(rule));
      await rules.collection.updateOne({}, { $set: { activation: 'PENDING' } });
      return rule.id;
    };
    const stored = async () => (await rules.collection.findOne({})) as unknown as { enabled: boolean; activation?: string; version: number; name: string };

    it('reads as enabled, in the product\'s list as well', async () => {
      const id = await pendingRule();
      expect((await ruleRepository.findById(id)).unwrap().enabled).toBe(true);
      expect((await ruleRepository.listByProduct(PRODUCT)).map((rule) => rule.enabled)).toEqual([true]);
    });

    it('stays in the form the previous release ignores when it is saved still enabled', async () => {
      const id = await pendingRule();
      const rule = (await ruleRepository.findById(id)).unwrap();
      expectOk(rule.update({ name: 'Acuse', trigger: rule.trigger, conditions: rule.conditions, actions: rule.actions, stopProcessing: false }, ctx()));
      expectOk(await ruleRepository.save(rule));
      expect(await stored()).toMatchObject({ name: 'Acuse', enabled: false, activation: 'PENDING' });
      expect((await ruleRepository.findById(id)).unwrap().enabled).toBe(true);
    });

    it('is no longer pending once an admin turns it off', async () => {
      const id = await pendingRule();
      const rule = (await ruleRepository.findById(id)).unwrap();
      rule.disable(ctx());
      expectOk(await ruleRepository.save(rule));
      expect((await stored()).enabled).toBe(false);
      expect((await ruleRepository.findById(id)).unwrap().enabled).toBe(false);
    });

    it('becomes a plain enabled rule when the pending ones are activated, at a new version: a save loaded before it conflicts', async () => {
      const id = await pendingRule();
      const loaded = (await ruleRepository.findById(id)).unwrap();
      const before = (await stored()).version;
      const pending = new MongoPendingAutomationRules(scoped(rules));
      expect(await pending.activatePending()).toBe(1);
      expect(await stored()).toEqual(expect.objectContaining({ enabled: true, version: before + 1 }));
      expect((await stored()).activation).toBeUndefined();
      expect(await pending.activatePending()).toBe(0);
      loaded.disable(ctx());
      expect((await ruleRepository.save(loaded)).isErr()).toBe(true);
    });
  });
});
