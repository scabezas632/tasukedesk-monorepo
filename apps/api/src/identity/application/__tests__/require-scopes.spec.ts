import { describe, expect, it } from 'vitest';
import { expectErr } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InsufficientScopeError } from '../../domain/api-key.errors.js';
import { requireScopes } from '../require-scopes.js';

const service = (...scopes: Array<'tickets:create' | 'tickets:read' | 'analytics:read'>): ActorRef => ({ type: 'SERVICE', productId: 'p-1', apiKeyId: 'k-1', scopes });

describe('requireScopes', () => {
  it.each([
    ['one required scope held', service('tickets:read'), ['tickets:read'], true],
    ['all required scopes held', service('tickets:read', 'analytics:read'), ['analytics:read', 'tickets:read'], true],
    ['more scopes than required', service('tickets:create', 'tickets:read'), ['tickets:read'], true],
    ['nothing required', service(), [], true],
    ['one of two required scopes held', service('tickets:read'), ['tickets:read', 'analytics:read'], false],
    ['the required scope missing', service('analytics:read'), ['tickets:read'], false],
    ['an agent, even a platform admin', { type: 'AGENT', agentId: 'a-1', platformAdmin: true, memberships: [], teamIds: [] }, ['tickets:read'], false],
    ['a customer', { type: 'CONTACT', contactId: 'c-1', productId: 'p-1', companyScope: true }, ['tickets:read'], false],
    ['the system', { type: 'SYSTEM', reason: 'x' }, ['tickets:read'], false],
  ] as const)('%s: allowed is %s', (_, actor, required, allowed) => {
    const result = requireScopes(actor, required);
    expect(result.isOk()).toBe(allowed);
    if (!allowed) expect(expectErr(result, InsufficientScopeError).required).toEqual(required);
  });
});
