import { describe, expect, it } from 'vitest';
import { draftToCreate, draftToUpdate, emptyRuleDraft } from '../../app/utils/automation-rule-draft';
import { checkAutomationStatusBody, createAutomationRuleBody, tryAutomationRuleBody, updateAutomationRuleBody } from '../utils/automation-rule-schemas';

const base = {
  name: 'Test',
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
  stopProcessing: false,
};

describe('createAutomationRuleBody (ADR-0085 BFF)', () => {
  it('refuses an empty name and a time threshold out of range', () => {
    expect(createAutomationRuleBody.safeParse({ ...base, name: '   ' }).success).toBe(false);
    expect(
      createAutomationRuleBody.safeParse({
        ...base,
        trigger: { type: 'TIME', after: { amount: 0, unit: 'DAYS' }, status: null },
      }).success,
    ).toBe(false);
    expect(
      createAutomationRuleBody.safeParse({
        ...base,
        trigger: { type: 'TIME', after: { amount: 366, unit: 'DAYS' }, status: null },
      }).success,
    ).toBe(false);
    expect(
      createAutomationRuleBody.safeParse({
        ...base,
        trigger: { type: 'TIME', after: { amount: 4, unit: 'DAYS' }, status: null },
      }).success,
    ).toBe(true);
  });

  it('accepts the «Campos modificados» trigger (ADR-0118 §13)', () => {
    expect(createAutomationRuleBody.safeParse({ ...base, trigger: { type: 'EVENT', event: 'CUSTOM_FIELDS_CHANGED' } }).success).toBe(true);
  });

  it('accepts a custom field condition by field id, and refuses one by key or without a value (ADR-0118 §13)', () => {
    const on = (condition: object) => createAutomationRuleBody.safeParse({ ...base, conditions: { all: [condition], any: [] } }).success;
    const fieldId = '00000000-0000-7000-8000-00000000f001';
    expect(on({ field: 'CUSTOM_FIELD', fieldId, operator: 'GT', value: 3 })).toBe(true);
    expect(on({ field: 'CUSTOM_FIELD', fieldId, operator: 'CONTAINS', value: 'planos' })).toBe(true);
    expect(on({ field: 'CUSTOM_FIELD', fieldId: 'project', operator: 'IS', value: 'x' })).toBe(false);
    expect(on({ field: 'CUSTOM_FIELD', fieldId, operator: 'IS', value: '' })).toBe(false);
  });

  it('accepts the condition on the required fields the customer still owes, and no other value (ADR-0145 §1)', () => {
    const on = (condition: object) => createAutomationRuleBody.safeParse({ ...base, conditions: { all: [condition], any: [] } }).success;
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'MISSING' })).toBe(true);
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS_NOT', value: 'COMPLETE' })).toBe(true);
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS', value: 'SOME' })).toBe(false);
    expect(on({ field: 'CUSTOMER_REQUIRED_FIELDS', operator: 'IS' })).toBe(false);
  });

  it('caps TIME triggers at 365 days for each unit', () => {
    const time = (amount: number, unit: 'MINUTES' | 'HOURS' | 'DAYS') => ({
      ...base,
      trigger: { type: 'TIME', after: { amount, unit }, status: null },
    });
    expect(createAutomationRuleBody.safeParse(time(365, 'DAYS')).success).toBe(true);
    expect(createAutomationRuleBody.safeParse(time(366, 'DAYS')).success).toBe(false);
    expect(createAutomationRuleBody.safeParse(time(525_600, 'MINUTES')).success).toBe(true);
    expect(createAutomationRuleBody.safeParse(time(525_601, 'MINUTES')).success).toBe(false);
    expect(createAutomationRuleBody.safeParse(time(8_760, 'HOURS')).success).toBe(true);
    expect(createAutomationRuleBody.safeParse(time(8_761, 'HOURS')).success).toBe(false);
  });
});

describe('tag conditions and actions (ADR-0091 §5)', () => {
  const TAG = '0d5f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a6b';
  it('accepts the conditions on the tags of the ticket and of its company, and the actions that add or remove a ticket tag', () => {
    const body = {
      ...base,
      conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: TAG }], any: [{ field: 'COMPANY_TAG', operator: 'IS_NOT', value: TAG }] },
      actions: [{ type: 'ADD_TICKET_TAG', tagId: TAG }, { type: 'REMOVE_TICKET_TAG', tagId: TAG }],
    };
    expect(createAutomationRuleBody.safeParse(body).success).toBe(true);
  });

  it('refuses a tag condition or action without a tag id', () => {
    expect(createAutomationRuleBody.safeParse({ ...base, conditions: { all: [{ field: 'TICKET_TAG', operator: 'IS', value: null }], any: [] } }).success).toBe(false);
    expect(createAutomationRuleBody.safeParse({ ...base, actions: [{ type: 'ADD_TICKET_TAG', tagId: '' }] }).success).toBe(false);
  });
});

describe('alias conditions (ADR-0116 §14)', () => {
  const ALIAS = '00000000-0000-7000-8000-0000000000f1';
  const on = (condition: object) => createAutomationRuleBody.safeParse({ ...base, conditions: { all: [condition], any: [] } }).success;

  it('accepts a condition on the alias the ticket entered through, by id, with either operator', () => {
    expect(on({ field: 'ALIAS', operator: 'IS', value: ALIAS })).toBe(true);
    expect(on({ field: 'ALIAS', operator: 'IS_NOT', value: ALIAS })).toBe(true);
  });

  it('refuses an alias condition by label, without an id or with extra keys, as the API does', () => {
    expect(on({ field: 'ALIAS', operator: 'IS', value: 'Facturación' })).toBe(false);
    expect(on({ field: 'ALIAS', operator: 'IS', value: null })).toBe(false);
    expect(on({ field: 'ALIAS', operator: 'IS', value: ALIAS, label: 'Facturación' })).toBe(false);
  });

  it('lets the rule editor save a rule with an alias condition, created or updated', () => {
    const draft = { ...emptyRuleDraft(), name: 'Facturación', conditions: { all: [{ field: 'ALIAS' as const, operator: 'IS' as const, value: ALIAS }], any: [] } };
    expect(createAutomationRuleBody.safeParse(draftToCreate(draft)).success).toBe(true);
    expect(updateAutomationRuleBody.safeParse(draftToUpdate(draft, 3)).success).toBe(true);
  });
});

describe('the action on one status and its check (ADR-0144 BFF)', () => {
  const statusId = '00000000-0000-7000-8000-0000000000c1';
  const scope = { trigger: base.trigger, conditions: base.conditions, action: { type: 'SET_STATUS', statusId } };

  it('takes a status by its id only', () => {
    expect(createAutomationRuleBody.safeParse({ ...base, actions: [{ type: 'SET_STATUS', statusId }] }).success).toBe(true);
    expect(createAutomationRuleBody.safeParse({ ...base, actions: [{ type: 'SET_STATUS', statusId: '' }] }).success).toBe(false);
    expect(createAutomationRuleBody.safeParse({ ...base, actions: [{ type: 'SET_STATUS', statusId, category: 'OPEN' }] }).success).toBe(false);
  });

  it('checks the trigger, the conditions and one action that changes the status', () => {
    expect(checkAutomationStatusBody.safeParse(scope).success).toBe(true);
    expect(checkAutomationStatusBody.safeParse({ ...scope, action: { type: 'SET_STATUS_CATEGORY', category: 'OPEN' } }).success).toBe(true);
    for (const wrong of [{ action: { type: 'SET_PRIORITY', priority: 'HIGH' } }, { action: undefined }, { name: 'Test' }]) {
      expect(checkAutomationStatusBody.safeParse({ ...scope, ...wrong }).success).toBe(false);
    }
  });
});

describe('tryAutomationRuleBody (ADR-0148 BFF)', () => {
  const body = { ticketNumber: 'IBU-1042', rule: { trigger: base.trigger, conditions: base.conditions, actions: base.actions } };

  it('takes the number of a ticket and the parts of a rule that decide what it does, and nothing else', () => {
    expect(tryAutomationRuleBody.parse({ ...body, ticketNumber: ' ibu-1042 ' })).toEqual({ ...body, ticketNumber: 'ibu-1042' });
    for (const wrong of [{ ticketNumber: ' ' }, { ticketNumber: 'x'.repeat(51) }, { rule: { ...body.rule, name: 'Test' } }, { rule: undefined }, { productId: 'p' }]) {
      expect(tryAutomationRuleBody.safeParse({ ...body, ...wrong }).success).toBe(false);
    }
  });

  it('takes the trigger «Se deriva a un equipo», a condition on its team and the team the tried escalation reached (ADR-0149)', () => {
    const team = '00000000-0000-7000-8000-0000000000b1';
    const escalated = { ticketNumber: 'IBU-1042', escalationTeamId: team, rule: { trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS_NOT', value: team }], any: [] }, actions: base.actions } };
    expect(tryAutomationRuleBody.parse(escalated)).toEqual(escalated);
    expect(tryAutomationRuleBody.safeParse({ ...escalated, escalationTeamId: 'not-an-id' }).success).toBe(false);
    expect(tryAutomationRuleBody.safeParse({ ...escalated, rule: { ...escalated.rule, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'CONTAINS', value: team }], any: [] } } }).success).toBe(false);
  });

  it('still takes a body without an escalation team', () => {
    expect(tryAutomationRuleBody.parse(body)).toEqual(body);
  });

  it('accepts the new trigger and condition when creating a rule', () => {
    const team = '00000000-0000-7000-8000-0000000000b1';
    const created = { ...base, trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [{ field: 'ESCALATION_TEAM', operator: 'IS', value: team }], any: [] } };
    expect(createAutomationRuleBody.safeParse(created).success).toBe(true);
  });
});

const requestProduct = '00000000-0000-7000-8000-0000000000c1';
const requestActions = [{ type: 'ADD_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000d1' }];
const requestRule = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: requestProduct }], any: [] }, actions: requestActions };

describe('the trigger «Se abre una solicitud interna» in the BFF (ADR-0151)', () => {
  it('takes the trigger and a condition on the product of the request, when creating a rule', () => {
    expect(createAutomationRuleBody.safeParse({ name: 'X', enabled: false, stopProcessing: false, ...requestRule }).success).toBe(true);
  });

  it('refuses a condition with no product or a wrong operator', () => {
    for (const wrong of [{ value: null }, { value: 'not-an-id' }, { operator: 'CONTAINS' }]) {
      const conditions = { all: [{ ...requestRule.conditions.all[0], ...wrong }], any: [] };
      expect(tryAutomationRuleBody.safeParse({ ticketNumber: 'IBU-1', rule: { ...requestRule, conditions } }).success).toBe(false);
    }
  });

  it('takes the product the tried request went to, and still takes a body without it', () => {
    const body = { ticketNumber: 'IBU-1042', rule: requestRule };
    expect(tryAutomationRuleBody.parse({ ...body, internalRequestProductId: requestProduct })).toEqual({ ...body, internalRequestProductId: requestProduct });
    expect(tryAutomationRuleBody.safeParse({ ...body, internalRequestProductId: 'not-an-id' }).success).toBe(false);
    expect(tryAutomationRuleBody.parse(body)).toEqual(body);
  });
});
