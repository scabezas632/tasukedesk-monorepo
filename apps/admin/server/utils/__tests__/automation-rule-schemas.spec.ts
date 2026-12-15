import { describe, expect, it } from 'vitest';
import { createAutomationRuleBody, tryAutomationRuleBody } from '../automation-rule-schemas';

const product = '00000000-0000-7000-8000-0000000000c1';
const actions = [{ type: 'ADD_TICKET_TAG', tagId: '00000000-0000-7000-8000-0000000000d1' }];
const rule = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [{ field: 'INTERNAL_REQUEST_PRODUCT', operator: 'IS_NOT', value: product }], any: [] }, actions };

describe('the trigger «Se abre una solicitud interna» in the BFF (ADR-0151)', () => {
  it('takes the trigger and a condition on the product of the request, when creating a rule', () => {
    expect(createAutomationRuleBody.safeParse({ name: 'X', enabled: false, stopProcessing: false, ...rule }).success).toBe(true);
  });

  it('refuses a condition with no product or a wrong operator', () => {
    for (const wrong of [{ value: null }, { value: 'not-an-id' }, { operator: 'CONTAINS' }]) {
      const conditions = { all: [{ ...rule.conditions.all[0], ...wrong }], any: [] };
      expect(tryAutomationRuleBody.safeParse({ ticketNumber: 'IBU-1', rule: { ...rule, conditions } }).success).toBe(false);
    }
  });

  it('takes the product the tried request went to, and still takes a body without it', () => {
    const body = { ticketNumber: 'IBU-1042', rule };
    expect(tryAutomationRuleBody.parse({ ...body, internalRequestProductId: product })).toEqual({ ...body, internalRequestProductId: product });
    expect(tryAutomationRuleBody.safeParse({ ...body, internalRequestProductId: 'not-an-id' }).success).toBe(false);
    expect(tryAutomationRuleBody.parse(body)).toEqual(body);
  });
});
