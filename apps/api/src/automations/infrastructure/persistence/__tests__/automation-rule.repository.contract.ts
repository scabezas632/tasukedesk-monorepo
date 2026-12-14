import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { AUTOMATION_RULES_REORDERED, AutomationRuleOrder } from '../../../domain/automation-rule-order.js';
import { AUTOMATION_RULE_CREATED, AUTOMATION_RULE_DELETED, AUTOMATION_RULE_UPDATED, AutomationRule } from '../../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../../domain/automation-rule.js';
import type { AutomationRuleOrderRepository, AutomationRuleRepository } from '../../../domain/automation-rule.repository.js';

export interface AutomationRuleRepositoryWorld {
  readonly rules: AutomationRuleRepository;
  readonly orders: AutomationRuleOrderRepository;
  reset(): Promise<void>;
  /** The events written with the rules and the orders, oldest first. */
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const QUICK_REPLY = '00000000-0000-7000-8000-0000000000f2';
const TAG = '00000000-0000-7000-8000-0000000000f3';
const OTHER_TAG = '00000000-0000-7000-8000-0000000000f4';

/** A rule with every kind of reference it can hold: the store keeps each id as a BSON UUID and gives it back as canonical text. */
const EVERYTHING: AutomationRuleDefinition = {
  name: 'Todo',
  trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: STATUS } },
  conditions: {
    all: [
      { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' },
      { field: 'TOPIC', operator: 'IS', value: TOPIC },
      { field: 'TOPIC', operator: 'IS_NOT', value: null },
      { field: 'PRIORITY', operator: 'IS_NOT', value: 'LOW' },
      { field: 'ASSIGNEE', operator: 'IS', value: ADA },
      { field: 'ASSIGNEE', operator: 'IS_NOT', value: null },
      { field: 'OWNER_TEAM', operator: 'IS', value: TEAM },
    ],
    any: [
      { field: 'COMPANY', operator: 'IS', value: COMPANY },
      { field: 'COMPANY', operator: 'IS', value: null },
      { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'BREACHED' },
      { field: 'STATUS_CATEGORY', operator: 'IS', value: 'SOLVED' },
      { field: 'STATUS', operator: 'IS_NOT', value: STATUS },
    ],
  },
  actions: [
    { type: 'SET_ASSIGNEE', agentId: null },
    { type: 'SET_PRIORITY', priority: 'HIGH' },
    { type: 'SET_TOPIC', topicId: TOPIC },
    { type: 'SET_STATUS_CATEGORY', category: 'CLOSED' },
    { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Cerrado por inactividad' } },
    { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: QUICK_REPLY } },
    { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Cerrado' }, // no id, like ASSIGNEE: never read back as the assignee
    { type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: TEAM }, text: 'Cerrado' },
    { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA, GRACE] }, text: 'Cerrado' },
    { type: 'SEND_CUSTOMER_NOTICE', template: 'Cerramos {{ticket.number}}' },
  ],
  stopProcessing: true,
};

/** The suite both the in-memory and the Mongo automation rule repositories must pass (ADR-0085 §4, §7). */
export function automationRuleRepositoryContract(make: () => Promise<AutomationRuleRepositoryWorld>): void {
  let world: AutomationRuleRepositoryWorld;
  const clock = new FakeClock(new Date('2026-10-24T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = () =>
    contextOfCurrentTenant(contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });
  const rule = (overrides: Partial<AutomationRuleDefinition & { productId: string }> = {}): AutomationRule =>
    expectOk(
      AutomationRule.create(
        { productId: PRODUCT, enabled: true, name: 'Urgentes', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }], stopProcessing: false, ...overrides },
        ctx(),
      ),
    );
  const stored = async (overrides: Partial<AutomationRuleDefinition & { productId: string }> = {}): Promise<AutomationRule> => {
    const created = rule(overrides);
    expectOk(await world.rules.save(created));
    return (await world.rules.findById(created.id)).unwrap();
  };

  it('stores a new rule with its event and reads it back at its next version', async () => {
    const created = rule();
    expectOk(await world.rules.save(created));
    expect((await world.rules.findById(created.id)).unwrap().toSnapshot()).toEqual({ ...created.toSnapshot(), version: 1 });
    expect(await world.events()).toEqual([{ type: AUTOMATION_RULE_CREATED, payload: { ruleId: created.id, productId: PRODUCT } }]);
  });

  it('keeps every kind of trigger, condition and action, with its ids as they were', async () => {
    const loaded = await stored(EVERYTHING);
    const { trigger, conditions, actions, stopProcessing } = loaded.toSnapshot();
    expect({ trigger, conditions, actions, stopProcessing }).toEqual({ trigger: EVERYTHING.trigger, conditions: EVERYTHING.conditions, actions: EVERYTHING.actions, stopProcessing: true });
  });

  // ADR-0091 §5: the tag conditions and actions keep their tag ids as they were.
  it('keeps the tag conditions and the tag actions, with their ids as they were', async () => {
    const conditions = { all: [{ field: 'TICKET_TAG', operator: 'IS', value: TAG }, { field: 'COMPANY_TAG', operator: 'IS_NOT', value: OTHER_TAG }], any: [{ field: 'COMPANY_TAG', operator: 'IS', value: TAG }] } as const;
    const actions = [{ type: 'ADD_TICKET_TAG', tagId: TAG }, { type: 'REMOVE_TICKET_TAG', tagId: OTHER_TAG }] as const;
    const loaded = (await stored({ conditions: { all: [...conditions.all], any: [...conditions.any] }, actions: [...actions] })).toSnapshot();
    expect({ conditions: loaded.conditions, actions: loaded.actions }).toEqual({ conditions, actions });
  });

  it('keeps the action that sets one status, with its id as it was (ADR-0144 §1)', async () => {
    const actions = [{ type: 'SET_STATUS', statusId: STATUS }] as const;
    expect((await stored({ actions: [...actions] })).toSnapshot().actions).toEqual(actions);
  });

  // ADR-0118 §13: a custom field condition keeps its field id (a BSON UUID in Mongo) and its typed value.
  it('keeps the custom field conditions, with their field ids and typed values as they were', async () => {
    const conditions = {
      all: [{ field: 'CUSTOM_FIELD', fieldId: TAG, operator: 'IS', value: 'obra-1' }, { field: 'CUSTOM_FIELD', fieldId: OTHER_TAG, operator: 'GT', value: 3.5 }],
      any: [{ field: 'CUSTOM_FIELD', fieldId: TAG, operator: 'IS_NOT', value: true }, { field: 'CUSTOM_FIELD', fieldId: OTHER_TAG, operator: 'CONTAINS', value: 'planos' }],
    } as const;
    const loaded = (await stored({ conditions: { all: [...conditions.all], any: [...conditions.any] } })).toSnapshot();
    expect(loaded.conditions).toEqual(conditions);
  });

  it('finds a rule by any letter case of its id, and nothing for a value that is not an id', async () => {
    const loaded = await stored();
    expect((await world.rules.findById(loaded.id.toUpperCase())).isSome()).toBe(true);
    expect((await world.rules.findById('not-an-id')).isNone()).toBe(true);
    expect((await world.rules.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
  });

  it('writes a change conditional on the version it was loaded with, and nothing for a stale one', async () => {
    const loaded = await stored();
    const stale = (await world.rules.findById(loaded.id)).unwrap();
    loaded.disable(ctx());
    expectOk(await world.rules.save(loaded));
    expectOk(stale.update({ name: 'Otra', trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'LOW' }], stopProcessing: false }, ctx()));
    expectErr(await world.rules.save(stale), ConcurrencyError);
    expect((await world.rules.findById(loaded.id)).unwrap().toSnapshot()).toMatchObject({ version: 2, enabled: false, name: 'Urgentes' });
    expect((await world.events()).map((event) => event.type)).not.toContain(AUTOMATION_RULE_UPDATED);
  });

  it('removes a deleted rule with its event, conditional on its version', async () => {
    const loaded = await stored();
    const stale = (await world.rules.findById(loaded.id)).unwrap();
    loaded.disable(ctx());
    expectOk(await world.rules.save(loaded));
    stale.delete(ctx());
    expectErr(await world.rules.save(stale), ConcurrencyError);
    const current = (await world.rules.findById(loaded.id)).unwrap();
    current.delete(ctx());
    expectOk(await world.rules.save(current));
    expect((await world.rules.findById(loaded.id)).isNone()).toBe(true);
    expect((await world.events()).filter((event) => event.type === AUTOMATION_RULE_DELETED)).toEqual([{ type: AUTOMATION_RULE_DELETED, payload: { ruleId: loaded.id, productId: PRODUCT } }]);
  });

  describe('the label a deleted rule leaves (ADR-0085 §5: its name stays in the history)', () => {
    it('keeps the id and name of a deleted rule for its product, by any letter case, and none for another product', async () => {
      const kept = await stored({ name: 'Sigue' });
      const gone = await stored({ name: 'Borrada' });
      await stored({ productId: OTHER_PRODUCT, name: 'Ajena' });
      expect(await world.rules.listDeletedLabels(PRODUCT)).toEqual([]);
      gone.delete(ctx());
      expectOk(await world.rules.save(gone));
      expect(await world.rules.listDeletedLabels(PRODUCT.toUpperCase())).toEqual([{ id: gone.id, name: 'Borrada' }]);
      expect(await world.rules.listDeletedLabels(OTHER_PRODUCT)).toEqual([]);
      expect(await world.rules.listDeletedLabels('not-an-id')).toEqual([]);
      expect((await world.rules.listByProduct(PRODUCT)).map((r) => r.id)).toEqual([kept.id]);
    });

    it('lists the labels in the order the rules were deleted, then by id, whatever order they were written in', async () => {
      const zeta = await stored({ name: 'Zeta' });
      const alfa = await stored({ name: 'Alfa' });
      const beta = await stored({ name: 'Beta' });
      zeta.delete(ctx());
      expectOk(await world.rules.save(zeta));
      // Written after Zeta's but stamped a minute earlier: another process with its own clock.
      clock.advance({ minutes: -1 });
      alfa.delete(ctx());
      expectOk(await world.rules.save(alfa));
      clock.advance({ minutes: 1 });
      beta.delete(ctx()); // the same instant as Zeta's: the id decides
      expectOk(await world.rules.save(beta));
      expect((await world.rules.listDeletedLabels(PRODUCT)).map((row) => row.name)).toEqual(['Alfa', 'Zeta', 'Beta']);
    });

    it('keeps the name the rule had when it was deleted', async () => {
      const loaded = await stored({ name: 'Antes' });
      expectOk(loaded.update({ name: 'Después', trigger: loaded.trigger, conditions: loaded.conditions, actions: loaded.actions, stopProcessing: false }, ctx()));
      expectOk(await world.rules.save(loaded));
      const current = (await world.rules.findById(loaded.id)).unwrap();
      current.delete(ctx());
      expectOk(await world.rules.save(current));
      expect(await world.rules.listDeletedLabels(PRODUCT)).toEqual([{ id: loaded.id, name: 'Después' }]);
    });

    it('leaves no label for a stale delete, which removes nothing', async () => {
      const loaded = await stored();
      const stale = (await world.rules.findById(loaded.id)).unwrap();
      loaded.disable(ctx());
      expectOk(await world.rules.save(loaded));
      stale.delete(ctx());
      expectErr(await world.rules.save(stale), ConcurrencyError);
      expect(await world.rules.listDeletedLabels(PRODUCT)).toEqual([]);
    });

    it('keeps the labels of each organization apart (ADR-0030)', async () => {
      const gone = await stored({ name: 'Borrada' });
      gone.delete(ctx());
      expectOk(await world.rules.save(gone));
      await inTenant(OTHER_TENANT_ID, async () => {
        expect(await world.rules.listDeletedLabels(PRODUCT)).toEqual([]);
      });
    });
  });

  it('lists the rules of one product, enabled or not, and none of another product', async () => {
    const first = await stored();
    const second = await stored({ name: 'Segunda' });
    second.disable(ctx());
    expectOk(await world.rules.save(second));
    await stored({ productId: OTHER_PRODUCT });
    expect((await world.rules.listByProduct(PRODUCT.toUpperCase())).map((r) => r.id).sort()).toEqual([first.id, second.id].sort());
    expect(await world.rules.listByProduct('not-an-id')).toEqual([]);
  });

  it('keeps the rules of each organization apart (ADR-0030)', async () => {
    const mine = await stored();
    await inTenant(OTHER_TENANT_ID, async () => {
      expect((await world.rules.findById(mine.id)).isNone()).toBe(true);
      expect(await world.rules.listByProduct(PRODUCT)).toEqual([]);
      expect((await world.orders.findByProduct(PRODUCT)).isNone()).toBe(true);
    });
  });

  describe('the order of a product\'s rules', () => {
    it('is none for a product that never had a rule, and for a value that is not an id', async () => {
      expect((await world.orders.findByProduct(PRODUCT)).isNone()).toBe(true);
      expect((await world.orders.findByProduct('not-an-id')).isNone()).toBe(true);
    });

    it('stores a new list and reads it back by any letter case of the product, at its next version', async () => {
      const order = AutomationRuleOrder.empty(PRODUCT);
      order.append(ADA);
      order.append(GRACE);
      expectOk(await world.orders.save(order));
      expect((await world.orders.findByProduct(PRODUCT.toUpperCase())).unwrap().toSnapshot()).toEqual({ productId: PRODUCT, version: 1, ruleIds: [ADA, GRACE] });
    });

    it('writes a reorder with its event, and nothing for a stale list', async () => {
      const order = AutomationRuleOrder.empty(PRODUCT);
      order.append(ADA);
      order.append(GRACE);
      expectOk(await world.orders.save(order));
      const loaded = (await world.orders.findByProduct(PRODUCT)).unwrap();
      const stale = (await world.orders.findByProduct(PRODUCT)).unwrap();
      expectOk(loaded.reorder([GRACE, ADA], ctx()));
      expectOk(await world.orders.save(loaded));
      stale.remove(ADA);
      expectErr(await world.orders.save(stale), ConcurrencyError);
      expect((await world.orders.findByProduct(PRODUCT)).unwrap().toSnapshot()).toEqual({ productId: PRODUCT, version: 2, ruleIds: [GRACE, ADA] });
      expect(await world.events()).toEqual([{ type: AUTOMATION_RULES_REORDERED, payload: { productId: PRODUCT } }]);
    });

    it('refuses a second new list for the same product: two first rules created at once', async () => {
      const first = AutomationRuleOrder.empty(PRODUCT);
      first.append(ADA);
      const second = AutomationRuleOrder.empty(PRODUCT);
      second.append(GRACE);
      expectOk(await world.orders.save(first));
      expectErr(await world.orders.save(second), ConcurrencyError);
      expect((await world.orders.findByProduct(PRODUCT)).unwrap().ruleIds).toEqual([ADA]);
    });
  });
}
