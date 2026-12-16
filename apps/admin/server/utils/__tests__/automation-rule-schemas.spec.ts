import { describe, expect, it } from 'vitest';
import { createAutomationRuleBody, tryAutomationRuleBody } from '../automation-rule-schemas';

const actions = [{ type: 'ADD_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000d1' }];
const rule = { trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions: { all: [{ field: 'ORIGIN_TICKET_STATE', operator: 'IS_NOT', value: 'DISCARDED' }], any: [] }, actions };

describe('the trigger «Termina el ticket de origen» in the BFF (ADR-0154)', () => {
  it('takes the trigger and a condition on the state of the origin ticket, when creating a rule', () => {
    expect(createAutomationRuleBody.safeParse({ name: 'X', enabled: false, stopProcessing: false, ...rule }).success).toBe(true);
  });

  it('refuses a condition with a state that is not one of the three, or a wrong operator', () => {
    for (const wrong of [{ value: 'OPEN' }, { value: null }, { operator: 'CONTAINS' }]) {
      const conditions = { all: [{ ...rule.conditions.all[0], ...wrong }], any: [] };
      expect(tryAutomationRuleBody.safeParse({ ticketNumber: 'IBU-1', rule: { ...rule, conditions } }).success).toBe(false);
    }
  });

  it('takes the state the tried origin ticket ended in, and still takes a body without it', () => {
    const body = { ticketNumber: 'IBU-1042', rule };
    for (const originState of ['SOLVED', 'CLOSED', 'DISCARDED']) expect(tryAutomationRuleBody.parse({ ...body, originState })).toEqual({ ...body, originState });
    expect(tryAutomationRuleBody.safeParse({ ...body, originState: 'OPEN' }).success).toBe(false);
    expect(tryAutomationRuleBody.parse(body)).toEqual(body);
  });
});
