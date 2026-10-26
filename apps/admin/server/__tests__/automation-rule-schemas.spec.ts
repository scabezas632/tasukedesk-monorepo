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
});
