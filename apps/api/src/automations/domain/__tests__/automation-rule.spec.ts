import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { InvalidAutomationRuleError } from '../automation-rule.errors.js';
import {
  AUTOMATION_RULE_CREATED,
  AUTOMATION_RULE_DELETED,
  AUTOMATION_RULE_DISABLED,
  AUTOMATION_RULE_ENABLED,
  AUTOMATION_RULE_UPDATED,
  AutomationRule,
  MAX_AUTOMATION_ACTIONS,
  MAX_AUTOMATION_CONDITIONS,
  MAX_AUTOMATION_RULE_NAME,
  parseStatusActionScope,
  thresholdMinutesOf,
} from '../automation-rule.js';
import type { AutomationAction, AutomationCondition, AutomationRuleDefinition, AutomationTrigger } from '../automation-rule.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const STATUS = '00000000-0000-7000-8000-0000000000c2';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const COMPANY = '00000000-0000-7000-8000-0000000000d1';
const QUICK_REPLY = '00000000-0000-7000-8000-0000000000f2';
const TAG = '00000000-0000-7000-8000-0000000000f3';
const OTHER_TAG = '00000000-0000-7000-8000-0000000000f4';
const OTHER_STATUS = '00000000-0000-7000-8000-0000000000f5';
const SECRET = 'Llamar a Jane al +56 9 8765 4321';

const clock = new FakeClock(new Date('2026-10-24T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] } });

const definition = (overrides: Partial<AutomationRuleDefinition> = {}): AutomationRuleDefinition => ({
  name: '  Urgentes al equipo  ',
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] },
  actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }],
  stopProcessing: false,
  ...overrides,
});
const create = (overrides: Partial<AutomationRuleDefinition> = {}, enabled = true) => AutomationRule.create({ productId: PRODUCT, enabled, ...definition(overrides) }, ctx());
const created = (overrides: Partial<AutomationRuleDefinition> = {}): AutomationRule => {
  const rule = expectOk(create(overrides));
  rule.pullEvents();
  return AutomationRule.fromSnapshot({ ...rule.toSnapshot(), version: 1 });
};
const refused = (overrides: Partial<AutomationRuleDefinition>): { field: string; reason: string } => {
  const error = expectErr(create(overrides), InvalidAutomationRuleError);
  return { field: error.field, reason: error.reason };
};

describe('AutomationRule (ADR-0085 §1-§4)', () => {
  describe('forgetTopic (ADR-0115 §2: a deleted topic leaves the rules that named it, which are paused)', () => {
    const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c9';
    const naming = (): Partial<AutomationRuleDefinition> => ({
      conditions: {
        all: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
        any: [{ field: 'TOPIC', operator: 'IS_NOT', value: TOPIC }, { field: 'TOPIC', operator: 'IS', value: OTHER_TOPIC }],
      },
      actions: [{ type: 'SET_TOPIC', topicId: TOPIC }, { type: 'SET_PRIORITY', priority: 'HIGH' }],
    });

    it('says where a rule names the topic: by a condition, by an action, or not at all', () => {
      expect(created(naming()).topicReference(TOPIC)).toEqual({ byCondition: true, byAction: true });
      expect(created({ conditions: { all: [], any: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }] } }).topicReference(TOPIC)).toEqual({ byCondition: true, byAction: false });
      expect(created({ actions: [{ type: 'SET_TOPIC', topicId: TOPIC }] }).topicReference(TOPIC)).toEqual({ byCondition: false, byAction: true });
      expect(created(naming()).topicReference(OTHER_TOPIC)).toEqual({ byCondition: true, byAction: false });
      expect(created().topicReference(TOPIC)).toEqual({ byCondition: false, byAction: false });
    });

    it('removes every condition on the topic and its SET_TOPIC action, keeps the rest, and pauses an enabled rule', () => {
      const rule = created(naming());
      rule.forgetTopic(TOPIC, ctx());
      expect(rule.toSnapshot()).toMatchObject({
        enabled: false,
        conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [{ field: 'TOPIC', operator: 'IS', value: OTHER_TOPIC }] },
        actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
      });
      expect(rule.pullEvents().map((e) => e.type)).toEqual([AUTOMATION_RULE_UPDATED, AUTOMATION_RULE_DISABLED]);
    });

    it('keeps a rule whose only action was SET_TOPIC storable, paused and without actions: an edit must add one before it is valid again', () => {
      const rule = created({ actions: [{ type: 'SET_TOPIC', topicId: TOPIC }] });
      rule.forgetTopic(TOPIC, ctx());
      expect(rule.toSnapshot()).toMatchObject({ enabled: false, actions: [] });
      expect(AutomationRule.fromSnapshot(rule.toSnapshot()).toSnapshot()).toEqual(rule.toSnapshot());
      expect(expectErr(rule.update(definition({ actions: [] }), ctx()), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'REQUIRED' });
    });

    it('records only the update for a rule that was already paused', () => {
      const rule = created(naming());
      rule.disable(ctx());
      rule.pullEvents();
      rule.forgetTopic(TOPIC, ctx());
      expect(rule.pullEvents().map((e) => e.type)).toEqual([AUTOMATION_RULE_UPDATED]);
    });

    it('changes and records nothing for a rule that does not name the topic', () => {
      const rule = created(naming());
      const before = rule.toSnapshot();
      rule.forgetTopic('00000000-0000-7000-8000-0000000000c8', ctx());
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.peekEvents()).toEqual([]);
    });
  });

  describe('repointCustomField (ADR-0120 §5 «Unificar»: the field of the product becomes an organization field)', () => {
    const LOCAL = '00000000-0000-7000-8000-00000000fa01';
    const ORG = '00000000-0000-7000-8000-00000000fb01';
    const OTHER_FIELD = '00000000-0000-7000-8000-00000000fa02';
    const naming = (): Partial<AutomationRuleDefinition> => ({
      conditions: {
        all: [{ field: 'CUSTOM_FIELD', fieldId: LOCAL, operator: 'IS', value: 'pro' }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
        any: [{ field: 'CUSTOM_FIELD', fieldId: LOCAL, operator: 'IS_NOT', value: 'basic' }, { field: 'CUSTOM_FIELD', fieldId: OTHER_FIELD, operator: 'IS', value: 3 }],
      },
    });

    it('points every CUSTOM_FIELD condition on the field to the new one, keeping operator, value and whether it runs, recording the update', () => {
      const rule = created(naming());
      expect(rule.repointCustomField(LOCAL, ORG, ctx())).toBe(true);
      expect(rule.toSnapshot()).toMatchObject({
        enabled: true,
        conditions: {
          all: [{ field: 'CUSTOM_FIELD', fieldId: ORG, operator: 'IS', value: 'pro' }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
          any: [{ field: 'CUSTOM_FIELD', fieldId: ORG, operator: 'IS_NOT', value: 'basic' }, { field: 'CUSTOM_FIELD', fieldId: OTHER_FIELD, operator: 'IS', value: 3 }],
        },
      });
      expect(rule.pullEvents().map((e) => [e.type, e.payload])).toEqual([[AUTOMATION_RULE_UPDATED, { ruleId: rule.id, productId: PRODUCT }]]);
    });

    it('changes nothing in a rule that does not name the field, nor a second time', () => {
      const rule = created(naming());
      expect(rule.repointCustomField(ORG, LOCAL, ctx())).toBe(false);
      expect(rule.repointCustomField(LOCAL, ORG, ctx())).toBe(true);
      rule.pullEvents();
      expect(rule.repointCustomField(LOCAL, ORG, ctx())).toBe(false);
      expect(rule.peekEvents()).toEqual([]);
    });
  });

  describe('forgetAliases (ADR-0116 §14: a removed alias leaves the rules that named it, which are paused)', () => {
    const ALIAS = '00000000-0000-7000-8000-0000000000a7';
    const OTHER_ALIAS = '00000000-0000-7000-8000-0000000000a8';
    const naming = (): Partial<AutomationRuleDefinition> => ({
      conditions: {
        all: [{ field: 'ALIAS', operator: 'IS', value: ALIAS }, { field: 'PRIORITY', operator: 'IS', value: 'URGENT' }],
        any: [{ field: 'ALIAS', operator: 'IS_NOT', value: ALIAS }, { field: 'ALIAS', operator: 'IS', value: OTHER_ALIAS }],
      },
    });

    it('says whether a rule names any of the aliases in a condition, of "all" or "any"', () => {
      expect(created(naming()).namesAlias([ALIAS])).toBe(true);
      expect(created(naming()).namesAlias(['00000000-0000-7000-8000-0000000000a9', OTHER_ALIAS])).toBe(true);
      expect(created(naming()).namesAlias([])).toBe(false);
      expect(created({ conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: ALIAS }], any: [] } }).namesAlias([ALIAS])).toBe(false);
    });

    it('removes every condition on those aliases, keeps the rest, and pauses an enabled rule', () => {
      const rule = created(naming());
      rule.forgetAliases([ALIAS], ctx());
      expect(rule.toSnapshot()).toMatchObject({
        enabled: false,
        conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [{ field: 'ALIAS', operator: 'IS', value: OTHER_ALIAS }] },
        actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }],
      });
      expect(rule.pullEvents().map((e) => e.type)).toEqual([AUTOMATION_RULE_UPDATED, AUTOMATION_RULE_DISABLED]);
    });

    it('records only the update for a paused rule, and nothing for a rule that names none of them', () => {
      const paused = created(naming());
      paused.disable(ctx());
      paused.pullEvents();
      paused.forgetAliases([OTHER_ALIAS], ctx());
      expect(paused.pullEvents().map((e) => e.type)).toEqual([AUTOMATION_RULE_UPDATED]);
      const other = created(naming());
      const before = other.toSnapshot();
      other.forgetAliases(['00000000-0000-7000-8000-0000000000a9'], ctx());
      expect(other.toSnapshot()).toEqual(before);
      expect(other.peekEvents()).toEqual([]);
    });
  });

  it('is created for its product, trimmed, with its definition, and announces itself by ids only', () => {
    const rule = expectOk(create());
    expect(rule.toSnapshot()).toMatchObject({
      version: 0,
      productId: PRODUCT,
      name: 'Urgentes al equipo',
      enabled: true,
      trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
      conditions: { all: [{ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }], any: [] },
      actions: [{ type: 'SET_ASSIGNEE', agentId: ADA }],
      stopProcessing: false,
      createdAt: clock.now(),
      updatedAt: clock.now(),
    });
    expect(rule.pullEvents().map((event) => [event.type, event.payload])).toEqual([[AUTOMATION_RULE_CREATED, { ruleId: rule.id, productId: PRODUCT }]]);
  });

  it('canonicalizes every id it keeps, in any letter case', () => {
    const rule = expectOk(
      create({
        conditions: { all: [{ field: 'TOPIC', operator: 'IS', value: TOPIC.toUpperCase() }], any: [{ field: 'STATUS', operator: 'IS_NOT', value: STATUS.toUpperCase() }] },
        actions: [{ type: 'SET_TOPIC', topicId: TOPIC.toUpperCase() }],
      }),
    );
    expect(rule.toSnapshot().conditions).toEqual({ all: [{ field: 'TOPIC', operator: 'IS', value: TOPIC }], any: [{ field: 'STATUS', operator: 'IS_NOT', value: STATUS }] });
    expect(rule.toSnapshot().actions).toEqual([{ type: 'SET_TOPIC', topicId: TOPIC }]);
  });

  it('starts disabled when asked: a new rule may be saved before it runs', () => {
    expect(expectOk(create({}, false)).toSnapshot().enabled).toBe(false);
  });

  describe('the trigger (§1)', () => {
    it.each<AutomationTrigger>([
      { type: 'EVENT', event: 'CUSTOMER_REPLIED' },
      { type: 'EVENT', event: 'STATUS_CHANGED' },
      { type: 'EVENT', event: 'ASSIGNEE_CHANGED' },
      { type: 'EVENT', event: 'PRIORITY_CHANGED' },
      { type: 'EVENT', event: 'TOPIC_CHANGED' },
      { type: 'EVENT', event: 'SLA_BREACHED' },
      { type: 'EVENT', event: 'ESCALATION_CREATED' },
      { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' }, // ADR-0118 §13: «Campos modificados»
      { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, // ADR-0149 §1: «Derivación a un equipo»
      { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, // ADR-0151 §1: «Se abre una solicitud interna»
      { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, // ADR-0154 §3: «Termina el ticket de origen»
      { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: null } },
      { type: 'TIME', after: { amount: 48, unit: 'HOURS' }, status: { category: 'WAITING_CUSTOMER', statusId: STATUS } },
      { type: 'TIME', after: { amount: 90, unit: 'MINUTES' }, status: null },
    ])('takes %j', (trigger) => {
      expect(expectOk(create({ trigger })).toSnapshot().trigger).toEqual(trigger);
    });

    it('counts a time threshold in minutes of time in the current status', () => {
      expect(thresholdMinutesOf({ amount: 4, unit: 'DAYS' })).toBe(5760);
      expect(thresholdMinutesOf({ amount: 48, unit: 'HOURS' })).toBe(2880);
      expect(thresholdMinutesOf({ amount: 90, unit: 'MINUTES' })).toBe(90);
    });

    it.each<[string, unknown, string]>([
      ['an unknown event', { type: 'EVENT', event: 'AGENT_REPLIED' }, 'INVALID'],
      ['an unknown kind', { type: 'WEBHOOK' }, 'INVALID'],
      ['a threshold of zero', { type: 'TIME', after: { amount: 0, unit: 'HOURS' }, status: null }, 'OUT_OF_RANGE'],
      ['a fractional threshold', { type: 'TIME', after: { amount: 1.5, unit: 'HOURS' }, status: null }, 'OUT_OF_RANGE'],
      ['a threshold over a year', { type: 'TIME', after: { amount: 366, unit: 'DAYS' }, status: null }, 'OUT_OF_RANGE'],
      ['an unknown unit', { type: 'TIME', after: { amount: 1, unit: 'WEEKS' }, status: null }, 'INVALID'],
      // §1: a time rule never looks at closed tickets, so a filter on that category would never match.
      ['a closed status', { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: { category: 'CLOSED', statusId: null } }, 'INVALID'],
      ['a status that is not an id', { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: { category: 'SOLVED', statusId: 'Resuelto' } }, 'INVALID'],
    ])('refuses %s', (_, trigger, reason) => {
      expect(refused({ trigger: trigger as AutomationTrigger })).toEqual({ field: 'trigger', reason });
    });
  });

  describe('the conditions (§2)', () => {
    it.each<AutomationCondition>([
      { field: 'CHANNEL', operator: 'IS', value: 'EMAIL' },
      { field: 'CHANNEL', operator: 'IS_NOT', value: 'INTERNAL' }, // ADR-0110 §2: an internal request
      { field: 'ORIGIN', operator: 'IS', value: 'NEW' },
      { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' },
      { field: 'ORIGIN', operator: 'IS', value: 'FOLLOW_UP' },
      { field: 'ORIGIN', operator: 'IS', value: 'IMPORTED' },
      { field: 'ORIGIN', operator: 'IS_NOT', value: 'MOVED' }, // ADR-0095 §4: opened by a move to another product
      { field: 'TOPIC', operator: 'IS', value: TOPIC },
      { field: 'TOPIC', operator: 'IS', value: null },
      { field: 'PRIORITY', operator: 'IS_NOT', value: 'LOW' },
      { field: 'ASSIGNEE', operator: 'IS', value: null },
      { field: 'ASSIGNEE', operator: 'IS_NOT', value: ADA },
      { field: 'OWNER_TEAM', operator: 'IS', value: TEAM },
      { field: 'COMPANY', operator: 'IS', value: COMPANY },
      { field: 'COMPANY', operator: 'IS', value: null },
      { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'AT_RISK' },
      { field: 'STATUS_CATEGORY', operator: 'IS', value: 'WAITING_CUSTOMER' },
      { field: 'STATUS', operator: 'IS', value: STATUS },
      { field: 'TICKET_TAG', operator: 'IS', value: TAG },
      { field: 'TICKET_TAG', operator: 'IS_NOT', value: TAG },
      { field: 'COMPANY_TAG', operator: 'IS', value: TAG },
      { field: 'COMPANY_TAG', operator: 'IS_NOT', value: TAG },
      { field: 'ALIAS', operator: 'IS', value: TAG },
      { field: 'ALIAS', operator: 'IS_NOT', value: TAG },
      { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' }, // ADR-0145 §1
      { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' },
    ])('takes %j, in "all" and in "any"', (condition) => {
      expect(expectOk(create({ conditions: { all: [condition], any: [condition] } })).toSnapshot().conditions).toEqual({ all: [condition], any: [condition] });
    });

    it('takes none at all: the rule applies to every ticket its trigger reaches', () => {
      expect(expectOk(create({ conditions: { all: [], any: [] } })).toSnapshot().conditions).toEqual({ all: [], any: [] });
    });

    // Golden rule 5 and §2: a status is named by its id, never by its name; a condition has no field for a name at all.
    it.each<[string, unknown]>([
      ['a status by name', { field: 'STATUS', operator: 'IS', value: 'Resuelto' }],
      ['a status name field', { field: 'STATUS_NAME', operator: 'IS', value: 'Resuelto' }],
      ['an unknown category', { field: 'STATUS_CATEGORY', operator: 'IS', value: 'DONE' }],
      ['an unknown operator', { field: 'PRIORITY', operator: 'CONTAINS', value: 'URGENT' }],
      ['an unknown channel', { field: 'CHANNEL', operator: 'IS', value: 'SLACK' }],
      ['an unknown origin', { field: 'ORIGIN', operator: 'IS', value: 'MERGED' }],
      ['no origin', { field: 'ORIGIN', operator: 'IS', value: null }],
      ['an unknown SLA clock', { field: 'SLA', operator: 'IS', clock: 'TAKE', value: 'BREACHED' }],
      ['an unknown SLA standing', { field: 'SLA', operator: 'IS', clock: 'RESOLUTION', value: 'LATE' }],
      ['an owner team that is not an id', { field: 'OWNER_TEAM', operator: 'IS', value: 'Mesa de ayuda' }],
      ['no owner team', { field: 'OWNER_TEAM', operator: 'IS', value: null }],
      // ADR-0091 §5: a tag by its id, never its name; "no tag at all" is not a tag condition.
      ['a ticket tag by name', { field: 'TICKET_TAG', operator: 'IS', value: 'Churn' }],
      ['no ticket tag', { field: 'TICKET_TAG', operator: 'IS', value: null }],
      ['a company tag by name', { field: 'COMPANY_TAG', operator: 'IS', value: 'Churn' }],
      ['no company tag', { field: 'COMPANY_TAG', operator: 'IS_NOT', value: null }],
      // ADR-0116 §14: an alias by its id, never its label; "no alias" is not an alias condition.
      ['an alias by label', { field: 'ALIAS', operator: 'IS', value: 'Facturación' }],
      ['no alias', { field: 'ALIAS', operator: 'IS', value: null }],
      ['an unknown state of the required fields', { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'PARTIAL' }],
      ['no state of the required fields', { field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: null }],
    ])('refuses %s', (_, condition) => {
      expect(refused({ conditions: { all: [condition as AutomationCondition], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
    });

    describe('the team of the escalation (ADR-0149 §2)', () => {
      const escalated: AutomationTrigger = { type: 'EVENT', event: 'ESCALATED_TO_TEAM' };

      it.each<AutomationCondition>([
        { field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM },
        { field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: TEAM },
      ])('takes %j on «Derivación a un equipo», in "all" and in "any"', (condition) => {
        expect(expectOk(create({ trigger: escalated, conditions: { all: [condition], any: [condition] } })).toSnapshot().conditions).toEqual({ all: [condition], any: [condition] });
      });

      // Any other trigger has no escalation that reached a team: the condition could never hold.
      it.each<AutomationTrigger>([
        { type: 'EVENT', event: 'ESCALATION_CREATED' },
        { type: 'EVENT', event: 'TICKET_CREATED' },
        { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: null },
      ])('refuses it on any other trigger: %j', (trigger) => {
        expect(refused({ trigger, conditions: { all: [], any: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });

      it.each<[string, unknown]>([
        ['a team by name', 'Tecnología'],
        ['no team', null],
      ])('refuses %s', (_, value) => {
        expect(refused({ trigger: escalated, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value } as AutomationCondition], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });
    });

    describe('the product of the internal request (ADR-0151 §2)', () => {
      const opened: AutomationTrigger = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };

      it.each<AutomationCondition>([
        { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT },
        { field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: OTHER_PRODUCT },
      ])('takes %j on «Se abre una solicitud interna», in "all" and in "any"', (condition) => {
        expect(expectOk(create({ trigger: opened, conditions: { all: [condition], any: [condition] } })).toSnapshot().conditions).toEqual({ all: [condition], any: [condition] });
      });

      // Any other trigger opens no request to a product: the condition could never hold.
      it.each<AutomationTrigger>([
        { type: 'EVENT', event: 'ESCALATED_TO_TEAM' },
        { type: 'EVENT', event: 'TICKET_CREATED' },
        { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: null },
      ])('refuses it on any other trigger: %j', (trigger) => {
        expect(refused({ trigger, conditions: { all: [], any: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT }] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });

      it.each<[string, unknown]>([
        ['a product by name', 'TI'],
        ['no product', null],
      ])('refuses %s', (_, value) => {
        expect(refused({ trigger: opened, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value } as AutomationCondition], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });
    });

    describe('the state of the origin ticket (ADR-0154 §4)', () => {
      const ended: AutomationTrigger = { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' };

      it.each<AutomationCondition>([
        { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' },
        { field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'CLOSED' },
        { field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'DISCARDED' },
      ])('takes %j on «Termina el ticket de origen», in "all" and in "any"', (condition) => {
        expect(expectOk(create({ trigger: ended, conditions: { all: [condition], any: [condition] } })).toSnapshot().conditions).toEqual({ all: [condition], any: [condition] });
      });

      // Any other trigger has no origin ticket that ended: the condition could never hold.
      it.each<AutomationTrigger>([
        { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' },
        { type: 'EVENT', event: 'ESCALATED_TO_TEAM' },
        { type: 'EVENT', event: 'TICKET_CREATED' },
        { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: null },
      ])('refuses it on any other trigger: %j', (trigger) => {
        expect(refused({ trigger, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value: 'SOLVED' }], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
        expect(refused({ trigger, conditions: { all: [], any: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'SOLVED' }] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });

      it.each<[string, unknown]>([
        ['a state that is not one', 'OPEN'],
        ['a state in lower case', 'solved'],
        ['no state', null],
        ['a number', 3],
      ])('refuses %s', (_, value) => {
        expect(refused({ trigger: ended, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS', value } as AutomationCondition], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });

      it('keeps «Producto de la solicitud» refused there: it belongs to the trigger of the request opened', () => {
        expect(refused({ trigger: ended, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT }], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });
    });

    describe('a custom field (ADR-0118 §13)', () => {
      const FIELD = '00000000-0000-7000-8000-0000000000a9';

      it.each<AutomationCondition>([
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: 'obra-1' },
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS_NOT', value: true },
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: 42.5 },
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'CONTAINS', value: 'planos' },
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'GT', value: 10 },
        { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'LT', value: -3 },
      ])('takes %j: whether its field takes it is the catalog\'s, checked when the rule is saved', (condition) => {
        expect(expectOk(create({ conditions: { all: [condition], any: [] } })).toSnapshot().conditions.all).toEqual([condition]);
      });

      it('keeps the field id in its canonical form', () => {
        const condition: AutomationCondition = { field: 'CUSTOM_FIELD', fieldId: FIELD.toUpperCase(), operator: 'IS', value: 'obra-1' };
        expect(expectOk(create({ conditions: { all: [condition], any: [] } })).toSnapshot().conditions.all).toEqual([{ ...condition, fieldId: FIELD }]);
      });

      it.each<[string, unknown]>([
        ['a field by key', { field: 'CUSTOM_FIELD', fieldId: 'projectId', operator: 'IS', value: 'obra-1' }],
        ['no field', { field: 'CUSTOM_FIELD', operator: 'IS', value: 'obra-1' }],
        ['an unknown operator', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'STARTS_WITH', value: 'obra' }],
        ['no value', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: null }],
        ['an empty value', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: '' }],
        ['a value longer than an option', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: 'x'.repeat(101) }],
        ['a number that is not finite', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: Number.POSITIVE_INFINITY }],
        ['a list', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'CONTAINS', value: ['planos'] }],
        ['contains a number', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'CONTAINS', value: 3 }],
        ['greater than a text', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'GT', value: '3' }],
        ['less than a checkbox', { field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'LT', value: true }],
        ['a custom field operator on another field', { field: 'PRIORITY', operator: 'GT', value: 'LOW' }],
      ])('refuses %s', (_, condition) => {
        expect(refused({ conditions: { all: [condition as AutomationCondition], any: [] } })).toEqual({ field: 'conditions', reason: 'INVALID' });
      });

      it('answers the custom fields its conditions name, once each', () => {
        const OTHER = '00000000-0000-7000-8000-0000000000aa';
        const rule = created({
          conditions: {
            all: [{ field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS', value: 'obra-1' }],
            any: [{ field: 'CUSTOM_FIELD', fieldId: FIELD, operator: 'IS_NOT', value: 'obra-2' }, { field: 'CUSTOM_FIELD', fieldId: OTHER, operator: 'GT', value: 1 }],
          },
        });
        expect(rule.customFieldIds()).toEqual([FIELD, OTHER]);
      });
    });

    it(`refuses more than ${MAX_AUTOMATION_CONDITIONS} conditions in a group`, () => {
      const many = Array.from({ length: MAX_AUTOMATION_CONDITIONS + 1 }, (): AutomationCondition => ({ field: 'PRIORITY', operator: 'IS', value: 'URGENT' }));
      expect(refused({ conditions: { all: many, any: [] } })).toEqual({ field: 'conditions', reason: 'TOO_MANY' });
      expect(refused({ conditions: { all: [], any: many } })).toEqual({ field: 'conditions', reason: 'TOO_MANY' });
    });
  });

  describe('the actions (§3)', () => {
    // ADR-0149 §3: a notice sent only when the ticket reaches some team tells the customer which internal team it went to (golden rule 1).
    it('refuses a customer notice on «Derivación a un equipo», and takes the internal actions there', () => {
      const trigger: AutomationTrigger = { type: 'EVENT', event: 'ESCALATED_TO_TEAM' };
      expect(refused({ trigger, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }] })).toEqual({ field: 'actions', reason: 'INVALID' });
      const actions: AutomationAction[] = [
        { type: 'ADD_TICKET_TAG', tagId: TAG },
        { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Derivado' } },
        { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'Derivado' },
      ];
      expect(expectOk(create({ trigger, actions })).toSnapshot().actions).toEqual(actions);
    });

    // ADR-0151 §3: a notice sent only when a request to another product is opened tells the customer an internal fact (golden rule 1).
    it('refuses a customer notice on «Se abre una solicitud interna», and takes the internal actions there', () => {
      const trigger: AutomationTrigger = { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' };
      expect(refused({ trigger, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }] })).toEqual({ field: 'actions', reason: 'INVALID' });
      const actions: AutomationAction[] = [
        { type: 'ADD_TICKET_TAG', tagId: TAG },
        { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Pedido a TI' } },
        { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'Pedido a TI' },
      ];
      expect(expectOk(create({ trigger, actions })).toSnapshot().actions).toEqual(actions);
    });

    // ADR-0154 §5: a notice sent when the origin ticket ends tells the customer an internal fact (golden rule 1).
    it('refuses a customer notice on «Termina el ticket de origen», and takes the internal actions there', () => {
      const trigger: AutomationTrigger = { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' };
      expect(refused({ trigger, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }] })).toEqual({ field: 'actions', reason: 'INVALID' });
      const actions: AutomationAction[] = [
        { type: 'ADD_TICKET_TAG', tagId: TAG },
        { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'El ticket de origen terminó' } },
        { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'El ticket de origen terminó' },
      ];
      expect(expectOk(create({ trigger, actions })).toSnapshot().actions).toEqual(actions);
    });

    it.each<AutomationAction>([
      { type: 'SET_ASSIGNEE', agentId: null },
      { type: 'SET_PRIORITY', priority: 'HIGH' },
      { type: 'SET_TOPIC', topicId: TOPIC },
      { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' },
      { type: 'SET_STATUS', statusId: STATUS },
      { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar la factura' } },
      { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: QUICK_REPLY } },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'Ticket urgente' },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'TEAM', teamId: TEAM }, text: 'Ticket urgente' },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'OWNER_TEAM' }, text: 'Ticket urgente' },
      { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA] }, text: 'Ticket urgente' },
      { type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos tu consulta {{ticket.number}} de {{product.name}}, {{contact.firstName}}.' },
      { type: 'ADD_TICKET_TAG', tagId: TAG },
      { type: 'REMOVE_TICKET_TAG', tagId: TAG },
    ])('takes %j', (action) => {
      expect(expectOk(create({ actions: [action] })).toSnapshot().actions).toEqual([action]);
    });

    it('trims the texts it keeps and lists each agent to notify once', () => {
      const rule = expectOk(
        create({
          actions: [
            { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: '  Revisar  ' } },
            { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA, ADA.toUpperCase()] }, text: ' Urgente ' },
            { type: 'SEND_CUSTOMER_NOTICE', template: '  Hola {{contact.firstName}}  ' },
          ],
        }),
      );
      expect(rule.toSnapshot().actions).toEqual([
        { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Revisar' } },
        { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [ADA] }, text: 'Urgente' },
        { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' },
      ]);
    });

    it('refuses a rule without actions, and one with too many', () => {
      expect(refused({ actions: [] })).toEqual({ field: 'actions', reason: 'REQUIRED' });
      const many = Array.from({ length: MAX_AUTOMATION_ACTIONS + 1 }, (): AutomationAction => ({ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'x' } }));
      expect(refused({ actions: many })).toEqual({ field: 'actions', reason: 'TOO_MANY' });
    });

    it('refuses to set the same field twice in one rule, and to send two notices', () => {
      expect(refused({ actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'SET_PRIORITY', priority: 'LOW' }] })).toEqual({ field: 'actions', reason: 'DUPLICATE' });
      expect(refused({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'a' }, { type: 'SEND_CUSTOMER_NOTICE', template: 'b' }] })).toEqual({ field: 'actions', reason: 'DUPLICATE' });
    });

    // ADR-0144 §1: one status action per rule, whichever its kind: two of them would contradict each other.
    it.each<[string, AutomationAction, AutomationAction]>([
      ['two exact statuses', { type: 'SET_STATUS', statusId: STATUS }, { type: 'SET_STATUS', statusId: OTHER_STATUS }],
      ['an exact status and a category', { type: 'SET_STATUS', statusId: STATUS }, { type: 'SET_STATUS_CATEGORY', category: 'OPEN' }],
      ['a category and an exact status', { type: 'SET_STATUS_CATEGORY', category: 'OPEN' }, { type: 'SET_STATUS', statusId: STATUS }],
    ])('refuses two status actions in one rule: %s', (_, first, second) => {
      expect(refused({ actions: [first, { type: 'SET_PRIORITY', priority: 'HIGH' }, second] })).toEqual({ field: 'actions', reason: 'DUPLICATE' });
    });

    it('keeps the id of the status to set in its canonical spelling', () => {
      expect(expectOk(create({ actions: [{ type: 'SET_STATUS', statusId: STATUS.toUpperCase() }] })).toSnapshot().actions).toEqual([{ type: 'SET_STATUS', statusId: STATUS }]);
    });

    describe('the parts that decide where a status action works (ADR-0144 §4)', () => {
      const parts = { trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [{ field: 'STATUS', operator: 'IS', value: STATUS.toUpperCase() }], any: [] }, action: { type: 'SET_STATUS', statusId: OTHER_STATUS.toUpperCase() } } as const;

      it('are checked and spelled as the ones of a rule', () => {
        expect(expectOk(parseStatusActionScope(parts))).toEqual({ ...parts, conditions: { all: [{ field: 'STATUS', operator: 'IS', value: STATUS }], any: [] }, action: { type: 'SET_STATUS', statusId: OTHER_STATUS } });
      });

      it.each<[string, object, { field: string; reason: string }]>([
        ['a trigger', { trigger: { type: 'EVENT', event: 'NOTHING' } }, { field: 'trigger', reason: 'INVALID' }],
        ['a condition', { conditions: { all: [{ field: 'STATUS', operator: 'IS', value: 'En progreso' }], any: [] } }, { field: 'conditions', reason: 'INVALID' }],
        ['a status', { action: { type: 'SET_STATUS', statusId: 'En progreso' } }, { field: 'actions', reason: 'INVALID' }],
        ['an action that changes no status', { action: { type: 'SET_PRIORITY', priority: 'HIGH' } }, { field: 'actions', reason: 'INVALID' }],
        ['the team of an escalation on another trigger (ADR-0149 §2)', { conditions: { all: [], any: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: TEAM }] } }, { field: 'conditions', reason: 'INVALID' }],
        ['the product of an internal request on another trigger (ADR-0151 §2)', { conditions: { all: [], any: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS', value: OTHER_PRODUCT }] } }, { field: 'conditions', reason: 'INVALID' }],
      ])('are refused as the ones of a rule: %s', (_, wrong, problem) => {
        expect(expectErr(parseStatusActionScope({ ...parts, ...wrong }), InvalidAutomationRuleError).problemField).toEqual(problem);
      });
    });

    // ADR-0091 §5: several tags in one rule, each once: adding and removing one tag in the same rule would contradict itself.
    it('takes several tags to add and remove, and refuses one tag named twice', () => {
      const actions: AutomationAction[] = [
        { type: 'ADD_TICKET_TAG', tagId: TAG.toUpperCase() },
        { type: 'ADD_TICKET_TAG', tagId: OTHER_TAG },
      ];
      expect(expectOk(create({ actions })).toSnapshot().actions).toEqual([{ type: 'ADD_TICKET_TAG', tagId: TAG }, { type: 'ADD_TICKET_TAG', tagId: OTHER_TAG }]);
      expect(refused({ actions: [{ type: 'ADD_TICKET_TAG', tagId: TAG }, { type: 'ADD_TICKET_TAG', tagId: TAG.toUpperCase() }] })).toEqual({ field: 'actions', reason: 'DUPLICATE' });
      expect(refused({ actions: [{ type: 'ADD_TICKET_TAG', tagId: TAG }, { type: 'REMOVE_TICKET_TAG', tagId: TAG }] })).toEqual({ field: 'actions', reason: 'DUPLICATE' });
    });

    it.each<[string, unknown, string]>([
      ['an unknown action', { type: 'SEND_REPLY', text: 'Hola' }, 'INVALID'],
      ['a tag to add by name', { type: 'ADD_TICKET_TAG', tagId: 'Churn' }, 'INVALID'],
      ['no tag to remove', { type: 'REMOVE_TICKET_TAG', tagId: null }, 'INVALID'],
      ['an assignee that is not an id', { type: 'SET_ASSIGNEE', agentId: 'ada' }, 'INVALID'],
      ['an unknown priority', { type: 'SET_PRIORITY', priority: 'CRITICAL' }, 'INVALID'],
      // ADR-0042: a change of topic never removes it.
      ['no topic', { type: 'SET_TOPIC', topicId: null }, 'INVALID'],
      ['an unknown category', { type: 'SET_STATUS_CATEGORY', category: 'DONE' }, 'INVALID'],
      // ADR-0144 §1: by id, never by name (golden rule 5).
      ['a status by its name', { type: 'SET_STATUS', statusId: 'En progreso' }, 'INVALID'],
      ['no status', { type: 'SET_STATUS', statusId: null }, 'INVALID'],
      ['an empty note', { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: '   ' } }, 'REQUIRED'],
      ['a note over the limit', { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'x'.repeat(5001) } }, 'TOO_LONG'],
      ['a quick reply that is not an id', { type: 'ADD_INTERNAL_NOTE', note: { source: 'QUICK_REPLY', quickReplyId: 'refund' } }, 'INVALID'],
      ['an empty notice to agents', { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: ' ' }, 'REQUIRED'],
      ['a notice to agents over the limit', { type: 'NOTIFY_AGENTS', recipients: { kind: 'ASSIGNEE' }, text: 'x'.repeat(501) }, 'TOO_LONG'],
      ['a notice to no agents', { type: 'NOTIFY_AGENTS', recipients: { kind: 'AGENTS', agentIds: [] }, text: 'x' }, 'INVALID'],
      ['a notice to an unknown kind of recipient', { type: 'NOTIFY_AGENTS', recipients: { kind: 'EVERYONE' }, text: 'x' }, 'INVALID'],
      ['an empty customer notice', { type: 'SEND_CUSTOMER_NOTICE', template: '' }, 'REQUIRED'],
      // Golden rule 1: only the allowed fields, never the content of a message nor internal data.
      ['a customer notice with a message body', { type: 'SEND_CUSTOMER_NOTICE', template: '{{message.body}}' }, 'UNKNOWN_FIELD'],
      ['a customer notice with the team of an escalation', { type: 'SEND_CUSTOMER_NOTICE', template: 'Lo revisa {{escalation.team}}' }, 'UNKNOWN_FIELD'],
      ['a customer notice with a broken field', { type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{ticket.number' }, 'MALFORMED'],
      ['a customer notice over the limit', { type: 'SEND_CUSTOMER_NOTICE', template: 'x'.repeat(2001) }, 'TOO_LONG'],
    ])('refuses %s', (_, action, reason) => {
      expect(refused({ actions: [action as AutomationAction] })).toEqual({ field: 'actions', reason });
    });

    // ADR-0050 §2 and ADR-0053 §2: the subject is the sender's only when the ticket was just created; later a rewrite of the help desk would be internal.
    it('lets a customer notice repeat the subject only on a rule of a ticket just created', () => {
      const notice: AutomationAction = { type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos «{{ticket.subject}}»' };
      expectOk(create({ trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, actions: [notice] }));
      expect(refused({ trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, actions: [notice] })).toEqual({ field: 'actions', reason: 'UNKNOWN_FIELD' });
      expect(refused({ trigger: { type: 'TIME', after: { amount: 1, unit: 'DAYS' }, status: null }, actions: [notice] })).toEqual({ field: 'actions', reason: 'UNKNOWN_FIELD' });
    });

    // ADR-0095 sections 6 and 10: the number the customer wrote in, only where a ticket of another product came before; never the subject there.
    it('lets a customer notice name the previous ticket number only on a rule of a ticket opened by a move or a split into another product', () => {
      const notice: AutomationAction = { type: 'SEND_CUSTOMER_NOTICE', template: 'Tu consulta {{ticket.previousNumber}} es ahora {{ticket.number}}' };
      for (const event of ['TICKET_CREATED_BY_MOVE', 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT'] as const) {
        expectOk(create({ trigger: { type: 'EVENT', event }, actions: [notice] }));
        expect(refused({ trigger: { type: 'EVENT', event }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.subject}}' }] })).toEqual({ field: 'actions', reason: 'UNKNOWN_FIELD' });
      }
      for (const event of ['TICKET_CREATED', 'CUSTOMER_REPLIED'] as const) {
        expect(refused({ trigger: { type: 'EVENT', event }, actions: [notice] })).toEqual({ field: 'actions', reason: 'UNKNOWN_FIELD' });
      }
    });
  });

  it.each([
    ['an empty name', '   ', 'REQUIRED'],
    ['a name over the limit', 'x'.repeat(MAX_AUTOMATION_RULE_NAME + 1), 'TOO_LONG'],
  ])('refuses %s', (_, name, reason) => {
    expect(refused({ name })).toEqual({ field: 'name', reason });
  });

  it('refuses a stop flag that is not a flag', () => {
    expect(refused({ stopProcessing: 'yes' as unknown as boolean })).toEqual({ field: 'stopProcessing', reason: 'INVALID' });
  });

  it('never puts its name, a note, a notice or a template in an event or an error', () => {
    const rule = expectOk(create({ name: SECRET, actions: [{ type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: SECRET } }, { type: 'SEND_CUSTOMER_NOTICE', template: SECRET }] }));
    expect(JSON.stringify(rule.pullEvents())).not.toContain('Jane');
    expect(expectErr(create({ name: SECRET, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: `${SECRET} {{x}}` }] }), InvalidAutomationRuleError).message).not.toContain('Jane');
  });

  describe('custom field placeholders (ADR-0118 §13)', () => {
    it('takes `{{ticket.fields.<key>}}` in a customer notice and in a note: which keys the rule may name is its catalog\'s', () => {
      const rule = created({
        actions: [
          { type: 'SEND_CUSTOMER_NOTICE', template: 'Obra {{ticket.fields.project}} de {{ticket.number}}' },
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Plan {{ ticket.fields.plan }}, obra {{ticket.fields.project}}' } },
          { type: 'ADD_INTERNAL_NOTE', note: { source: 'TEXT', text: 'Sin campos {{ticket.number}}' } },
        ],
      });
      expect(rule.customFieldPlaceholders()).toEqual({ notices: ['project'], notes: ['plan', 'project'] });
    });

    it('refuses in a customer notice a placeholder that is no key a field may have', () => {
      expect(refused({ actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Obra {{ticket.fields.1st}}' }] })).toEqual({ field: 'actions', reason: 'UNKNOWN_FIELD' });
    });
  });

  describe('update', () => {
    it('replaces the whole definition and announces it', () => {
      const rule = created();
      clock.advance({ minutes: 5 });
      expectOk(rule.update(definition({ name: 'Otro nombre', stopProcessing: true }), ctx()));
      expect(rule.toSnapshot()).toMatchObject({ name: 'Otro nombre', stopProcessing: true, updatedAt: clock.now() });
      expect(rule.pullEvents().map((event) => [event.type, event.payload])).toEqual([[AUTOMATION_RULE_UPDATED, { ruleId: rule.id, productId: PRODUCT }]]);
    });

    it('changes nothing and announces nothing for the same definition', () => {
      const rule = created();
      const before = rule.toSnapshot();
      expectOk(rule.update(definition(), ctx()));
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.pullEvents()).toEqual([]);
    });

    it('refuses an invalid definition and keeps the one it had', () => {
      const rule = created();
      const before = rule.toSnapshot();
      expectErr(rule.update(definition({ actions: [] }), ctx()), InvalidAutomationRuleError);
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.pullEvents()).toEqual([]);
    });

    // ADR-0149 §3, golden rule 1: moving a rule with a customer notice to «Se deriva a un equipo» is refused, not only creating one.
    it('refuses to move a rule that sends a customer notice to «Se deriva a un equipo», and keeps the one it had', () => {
      const actions: AutomationAction[] = [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }];
      const rule = created({ trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, actions });
      const before = rule.toSnapshot();
      expect(expectErr(rule.update(definition({ trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, actions }), ctx()), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.pullEvents()).toEqual([]);
    });

    // ADR-0151 §3, golden rule 1: the same refusal when a rule with a customer notice moves to «Se abre una solicitud interna».
    it('refuses to move a rule that sends a customer notice to «Se abre una solicitud interna», and keeps the one it had', () => {
      const actions: AutomationAction[] = [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }];
      const rule = created({ trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, actions });
      const before = rule.toSnapshot();
      expect(expectErr(rule.update(definition({ trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, actions }), ctx()), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.pullEvents()).toEqual([]);
    });

    // ADR-0154 §5: the same refusal when a rule with a customer notice moves to «Termina el ticket de origen».
    it('refuses to move a rule that sends a customer notice to «Termina el ticket de origen», and keeps the one it had', () => {
      const actions: AutomationAction[] = [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }];
      const rule = created({ trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, actions });
      const before = rule.toSnapshot();
      expect(expectErr(rule.update(definition({ trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, actions }), ctx()), InvalidAutomationRuleError)).toMatchObject({ field: 'actions', reason: 'INVALID' });
      expect(rule.toSnapshot()).toEqual(before);
      expect(rule.pullEvents()).toEqual([]);
    });
  });

  describe('enable, disable and delete (§7)', () => {
    it('turns off and on, once each, announcing each change', () => {
      const rule = created();
      rule.disable(ctx());
      rule.disable(ctx());
      expect(rule.toSnapshot().enabled).toBe(false);
      rule.enable(ctx());
      rule.enable(ctx());
      expect(rule.toSnapshot().enabled).toBe(true);
      expect(rule.pullEvents().map((event) => event.type)).toEqual([AUTOMATION_RULE_DISABLED, AUTOMATION_RULE_ENABLED]);
    });

    it('is deleted once, enabled or not', () => {
      const rule = created();
      rule.delete(ctx());
      rule.delete(ctx());
      expect(rule.isDeleted).toBe(true);
      expect(rule.pullEvents().map((event) => [event.type, event.payload])).toEqual([[AUTOMATION_RULE_DELETED, { ruleId: rule.id, productId: PRODUCT }]]);
    });
  });

  it('round-trips through its snapshot', () => {
    const rule = created();
    expect(AutomationRule.fromSnapshot(rule.toSnapshot()).toSnapshot()).toEqual(rule.toSnapshot());
  });
});
