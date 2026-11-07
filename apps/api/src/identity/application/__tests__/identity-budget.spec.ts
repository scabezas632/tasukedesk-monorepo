import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { identityBudgetKey } from '../identity-budget.js';

describe('the budget key of a verified identity (ADR-0046 §6)', () => {
  it('names the organization, the provider and the subject, in that order', () => {
    expect(identityBudgetKey({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', subject: 'subject-1' })).toBe(`${TEST_TENANT_ID}:acme-entra:subject-1`);
  });

  it('gives each organization, provider and subject its own budget, a subject with colons included', () => {
    const keys = [
      identityBudgetKey({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', subject: 'a:b' }),
      identityBudgetKey({ tenantId: TEST_TENANT_ID, provider: 'acme-entra', subject: 'a' }),
      identityBudgetKey({ tenantId: TEST_TENANT_ID, provider: 'other-sso', subject: 'a:b' }),
    ];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives the same identity a budget of its own in each organization', () => {
    const identity = { provider: 'acme-entra', subject: 'subject-1' };
    expect(identityBudgetKey({ ...identity, tenantId: TEST_TENANT_ID })).not.toBe(identityBudgetKey({ ...identity, tenantId: OTHER_TENANT_ID }));
  });
});
