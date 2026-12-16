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
import { AutomationRuleOrderSchema, AutomationRuleSchema, AutomationRuleTombstoneSchema } from '../automation-rule.schema.js';
import type { AutomationRuleDoc, AutomationRuleOrderDoc, AutomationRuleTombstoneDoc } from '../automation-rule.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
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
  let tombstones: Model<AutomationRuleTombstoneDoc>;
  let outbox: Model<OutboxDoc>;
  let ruleRepository: MongoAutomationRuleRepository;
  let orderRepository: MongoAutomationRuleOrderRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    rules = db.connection.model<AutomationRuleDoc>('AutomationRule', AutomationRuleSchema);
    orders = db.connection.model<AutomationRuleOrderDoc>('AutomationRuleOrder', AutomationRuleOrderSchema);
    tombstones = db.connection.model<AutomationRuleTombstoneDoc>('AutomationRuleTombstone', AutomationRuleTombstoneSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([rules.init(), orders.init(), tombstones.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(automationsEventSchemas)) schemas.register(type, schema); // the real contracts
    const writer = new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas));
    ruleRepository = new MongoAutomationRuleRepository(scoped(rules), writer, scoped(tombstones));
    orderRepository = new MongoAutomationRuleOrderRepository(scoped(orders), writer);
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([rules.deleteMany({}), orders.deleteMany({}), tombstones.deleteMany({}), outbox.deleteMany({})]);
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
          conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: ID }], any: [{ field: 'TICKET_TAG', operator: 'IS', value: ID }, { field: 'COMPANY_TAG', operator: 'IS', value: ID }] },
          actions: [
            { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ID] }, text: 'x' },
            { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: ID } },
            { type: 'ADD_TICKET_TAG', tagId: ID },
            { type: 'REMOVE_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000fe' },
            { type: 'SET_STATUS', statusId: '00000000-0000-7000-8000-0000000000fd' },
          ],
          stopProcessing: false,
        },
        contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })),
      ),
    );
    expectOk(await ruleRepository.save(created));
    const doc = (await rules.collection.findOne({})) as unknown as {
      trigger: { status: { statusId: unknown } };
      conditions: { all: { value: unknown }[]; any: { value: unknown }[] };
      actions: [{ recipients: { agentIds: unknown[] } }, { note: { quickReplyId: unknown } }, { tagId: unknown }, { tagId: unknown }, { statusId: unknown }];
    };
    const tagIds = [doc.conditions.any[0]?.value, doc.conditions.any[1]?.value, doc.actions[2].tagId, doc.actions[3].tagId];
    for (const stored of [doc.trigger.status.statusId, doc.conditions.all[0]?.value, doc.actions[0].recipients.agentIds[0], doc.actions[1].note.quickReplyId, ...tagIds, doc.actions[4].statusId]) {
      expect(stored).toBeInstanceOf(mongo.Binary);
      expect((stored as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
    }
    const indexes = await rules.collection.indexes();
    expect(indexes.map((index) => Object.keys(index.key).join(','))).toContain('tenantId,productId,_id');
  });

  // ADR-0149 §2: «Equipo de la derivación» names its team by id, like the owner team.
  it('stores the team of an escalation condition as a BSON UUID and reads it back as canonical text', async () => {
    await reset();
    const condition = { field: 'ESCALATION_TEAM', operator: 'IS', value: ID } as const;
    const created = expectOk(
      AutomationRule.create(
        { productId: PRODUCT, enabled: true, name: 'TI', trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [condition], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false },
        contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })),
      ),
    );
    expectOk(await ruleRepository.save(created));
    const doc = (await rules.collection.findOne({})) as unknown as { trigger: unknown; conditions: { all: { value: unknown }[] } };
    expect(doc.trigger).toEqual({ type: 'EVENT', event: 'ESCALATED_TO_TEAM' });
    expect(doc.conditions.all[0]?.value).toBeInstanceOf(mongo.Binary);
    expect((doc.conditions.all[0]?.value as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
    expect((await ruleRepository.findById(created.id)).unwrap().conditions).toEqual({ all: [condition], any: [] });
  });

  // ADR-0151 §2: «Producto de la solicitud» names its product by id, like the escalation team.
  it('stores the product of an internal request condition as a BSON UUID and reads it back as canonical text', async () => {
    await reset();
    const condition = { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: ID } as const;
    const created = expectOk(
      AutomationRule.create(
        { productId: PRODUCT, enabled: true, name: 'A TI', trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [condition], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false },
        contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })),
      ),
    );
    expectOk(await ruleRepository.save(created));
    const doc = (await rules.collection.findOne({})) as unknown as { trigger: unknown; conditions: { all: { value: unknown }[] } };
    expect(doc.trigger).toEqual({ type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' });
    expect(doc.conditions.all[0]?.value).toBeInstanceOf(mongo.Binary);
    expect((doc.conditions.all[0]?.value as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
    expect((await ruleRepository.findById(created.id)).unwrap().conditions).toEqual({ all: [condition], any: [] });
  });

  // ADR-0154 §4: «Estado del ticket de origen» holds a code, not an id: it is stored as the text it is and read back as it was.
  it('stores the trigger of an origin ticket ended and its state condition as plain text, and reads them back', async () => {
    await reset();
    const condition = { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'DISCARDED' } as const;
    const created = expectOk(
      AutomationRule.create(
        { productId: PRODUCT, enabled: true, name: 'Origen', trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions: { all: [condition], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false },
        contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } })),
      ),
    );
    expectOk(await ruleRepository.save(created));
    const doc = (await rules.collection.findOne({})) as unknown as { trigger: unknown; conditions: { all: unknown[] } };
    expect(doc.trigger).toEqual({ type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' });
    expect(doc.conditions.all).toEqual([condition]);
    const read = (await ruleRepository.findById(created.id)).unwrap();
    expect(read.trigger).toEqual({ type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' });
    expect(read.conditions).toEqual({ all: [condition], any: [] });
  });

  describe('the tombstone of a deleted rule (ADR-0085 §5)', () => {
    const deletable = async (): Promise<AutomationRule> => {
      await reset();
      const created = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'Borrada', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx()));
      expectOk(await ruleRepository.save(created));
      return (await ruleRepository.findById(created.id)).unwrap();
    };

    it('stores the rule and product ids as BSON UUIDs with the tenant, indexed by tenant and product', async () => {
      const rule = await deletable();
      rule.delete(ctx());
      expectOk(await ruleRepository.save(rule));
      const doc = (await tombstones.collection.findOne({})) as unknown as { _id: unknown; tenantId: unknown; productId: unknown; name: string; deletedAt: unknown };
      for (const stored of [doc._id, doc.tenantId, doc.productId]) {
        expect(stored).toBeInstanceOf(mongo.Binary);
        expect((stored as InstanceType<typeof mongo.Binary>).sub_type).toBe(mongo.Binary.SUBTYPE_UUID);
      }
      expect(doc.name).toBe('Borrada');
      expect(doc.deletedAt).toBeInstanceOf(Date);
      const indexes = await tombstones.collection.indexes();
      expect(indexes.map((index) => Object.keys(index.key).join(','))).toContain('tenantId,productId,_id');
    });

    it('deletes nothing and records no event when its tombstone cannot be written: one transaction', async () => {
      const rule = await deletable();
      // A tombstone already there with the same id: its insert fails inside the transaction of the delete.
      await tombstones.collection.insertOne({ _id: toBinary(rule.id), tenantId: toBinary(TEST_TENANT_ID), productId: toBinary(PRODUCT), name: 'x', deletedAt: new Date() } as never);
      rule.delete(ctx());
      await expect(ruleRepository.save(rule)).rejects.toThrow();
      expect((await ruleRepository.findById(rule.id)).isSome()).toBe(true);
      expect(await outbox.countDocuments({ type: 'automations.rule-deleted' })).toBe(0);
    });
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
