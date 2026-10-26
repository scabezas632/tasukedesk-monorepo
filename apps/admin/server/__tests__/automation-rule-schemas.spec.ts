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

  it('accepts a 365-day ceiling in DAYS, HOURS and MINUTES and refuses one step over each', () => {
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
