import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { SatisfactionReportPolicy } from '../satisfaction-report.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const agent = (role: ProductRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: '00000000-0000-7000-8000-00000000ad02',
  tenantAdmin,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds: [],
});

describe('SatisfactionReportPolicy.checkBreakdown: who sees the CSAT report by dimension', () => {
  const policy = new SatisfactionReportPolicy();

  it('refuses the breakdown by assignee to an AGENT even when the product opens the report to agents, and allows the one by team', () => {
    expect(expectErr(policy.checkBreakdown(agent('AGENT'), PRODUCT, 'AGENT', 'assignee'), ProductAdministrationNotAllowedError).required).toBe('SUPERVISOR');
    expectOk(policy.checkBreakdown(agent('AGENT'), PRODUCT, 'AGENT', 'ownerTeam'));
  });

  it.each([
    ['AGENT', 'SUPERVISOR', 'assignee', true],
    ['AGENT', 'PRODUCT_ADMIN', 'assignee', true],
    ['AGENT', 'AGENT', 'topic', true],
    ['AGENT', 'AGENT', 'channel', true],
    ['SUPERVISOR', 'AGENT', 'ownerTeam', false],
    ['SUPERVISOR', 'SUPERVISOR', 'assignee', true],
    ['PRODUCT_ADMIN', 'SUPERVISOR', 'assignee', false],
    ['PRODUCT_ADMIN', 'SUPERVISOR', 'topic', false],
    ['PRODUCT_ADMIN', 'PRODUCT_ADMIN', 'assignee', true],
  ] as const)('with minimum %s, a %s sees the breakdown by %s: %s', (minimum, role, dimension, allowed) => {
    const result = policy.checkBreakdown(agent(role), PRODUCT, minimum, dimension);
    if (allowed) expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe(minimum);
  });

  // ADR-0121 §5: a product may open the report to VIEWER; the breakdown by assignee still needs SUPERVISOR.
  it.each([
    ['VIEWER', 'VIEWER', 'topic', null],
    ['VIEWER', 'VIEWER', 'ownerTeam', null],
    ['VIEWER', 'VIEWER', 'assignee', 'SUPERVISOR'],
    ['VIEWER', 'AGENT', 'channel', null],
    ['AGENT', 'VIEWER', 'topic', 'AGENT'],
    ['SUPERVISOR', 'VIEWER', 'ownerTeam', 'SUPERVISOR'],
    ['PRODUCT_ADMIN', 'VIEWER', 'topic', 'PRODUCT_ADMIN'],
  ] as const)('with minimum %s, a %s sees the breakdown by %s unless it needs %s', (minimum, role, dimension, required) => {
    const result = policy.checkBreakdown(agent(role), PRODUCT, minimum, dimension);
    if (required === null) expectOk(result);
    else expect(expectErr(result, ProductAdministrationNotAllowedError).required).toBe(required);
  });

  it('refuses a VIEWER minimum to someone without a role in the product, as a non-member', () => {
    expect(expectErr(policy.check(agent(null, true), PRODUCT, 'VIEWER'), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
  });

  it('never lets a tenant admin without a role in the product see it', () => {
    expect(expectErr(policy.checkBreakdown(agent(null, true), PRODUCT, 'AGENT', 'channel'), ProductAdministrationNotAllowedError).required).toBe('PRODUCT_MEMBER');
  });
});
