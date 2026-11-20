import { describe, expect, it } from 'vitest';
import { createAutomationRuleBody } from '../utils/automation-rule-schemas';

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
