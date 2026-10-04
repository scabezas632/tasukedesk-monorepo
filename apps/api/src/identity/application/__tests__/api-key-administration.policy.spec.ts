import { describe, expect, it } from 'vitest';
import { expectErr } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InsufficientRoleError } from '../../domain/identity.errors.js';
import { ApiKeyAdministrationPolicy } from '../api-key-administration.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const agent = (platformAdmin: boolean, memberships: Extract<ActorRef, { type: 'AGENT' }>['memberships'] = []): ActorRef => ({
  type: 'AGENT', agentId: '00000000-0000-7000-8000-00000000ad01', platformAdmin, memberships, teamIds: [],
});

describe('ApiKeyAdministrationPolicy (ADR-0017: only PLATFORM_ADMIN manages API keys)', () => {
  const policy = new ApiKeyAdministrationPolicy();

  it('allows a platform admin, with or without a product membership', () => {
    expect(policy.check(agent(true)).isOk()).toBe(true);
    expect(policy.check(agent(true, [{ productId: PRODUCT, role: 'AGENT' }])).isOk()).toBe(true);
  });

  it.each([
    ['an agent without the mark', agent(false)],
    ['a PRODUCT_ADMIN of the product', agent(false, [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }])],
    ['a SUPERVISOR of the product', agent(false, [{ productId: PRODUCT, role: 'SUPERVISOR' }])],
    ['a customer', { type: 'CONTACT', contactId: 'c-1', productId: PRODUCT, companyScope: true }],
    ['a service, even with every scope', { type: 'SERVICE', productId: PRODUCT, apiKeyId: 'k-1', scopes: ['tickets:create', 'tickets:read', 'analytics:read'] }],
    ['the system', { type: 'SYSTEM', reason: 'scheduler' }],
  ] satisfies ReadonlyArray<readonly [string, ActorRef]>)('denies %s with INSUFFICIENT_ROLE naming PLATFORM_ADMIN', (_, actor) => {
    const error = expectErr(policy.check(actor), InsufficientRoleError);
    expect(error.required).toBe('PLATFORM_ADMIN');
  });
});
