import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../../domain/identity.errors.js';
import { ADMINISTRATION_ACTIONS, AgentAdministrationPolicy } from '../agent-administration.policy.js';
import type { AdministrationAction } from '../agent-administration.policy.js';

const agent = (agentId: string, platformAdmin: boolean, role?: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): ActorRef => ({
  type: 'AGENT',
  agentId,
  platformAdmin,
  memberships: role === undefined ? [] : [{ productId: 'p-1', role }],
  teamIds: [],
});
const OTHER = 'target-agent';
const SELF_ACTIONS: readonly AdministrationAction[] = ['GRANT_PRODUCT_ROLE', 'REVOKE_PRODUCT_ROLE', 'SET_PLATFORM_ADMIN', 'DEACTIVATE_AGENT'];

describe('AgentAdministrationPolicy (role x action)', () => {
  const policy = new AgentAdministrationPolicy();

  describe.each(ADMINISTRATION_ACTIONS)('%s', (action) => {
    it('is allowed for a platform admin acting on another agent', () => {
      expectOk(policy.check(agent('admin', true), action, OTHER));
    });

    it.each<[string, ActorRef]>([
      ['an agent without any role', agent('a', false)],
      ['an AGENT', agent('a', false, 'AGENT')],
      ['a SUPERVISOR', agent('a', false, 'SUPERVISOR')],
      ['a PRODUCT_ADMIN', agent('a', false, 'PRODUCT_ADMIN')],
      ['a contact', { type: 'CONTACT', contactId: 'c', productId: 'p-1', companyScope: false }],
      ['a service', { type: 'SERVICE', productId: 'p-1', apiKeyId: 'k', scopes: ['tickets:create'] }],
      ['the system', { type: 'SYSTEM', reason: 'scheduler' }],
    ])('is denied for %s', (_, actor) => {
      expect(expectErr(policy.check(actor, action, OTHER), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
    });
  });

  it.each(SELF_ACTIONS)('bans %s on oneself, even for a platform admin', (action) => {
    expectErr(policy.check(agent('admin', true), action, 'admin'), SelfAdministrationNotAllowedError);
  });

  it('still lets a platform admin link another identity to itself (it adds no privilege)', () => {
    expectOk(policy.check(agent('admin', true), 'LINK_IDENTITY', 'admin'));
  });

  it('reports a missing platform admin mark before the self check, so a non-admin learns nothing about targets', () => {
    expectErr(policy.check(agent('a', false), 'SET_PLATFORM_ADMIN', 'a'), InsufficientRoleError);
  });

  it('registering has no target agent yet', () => {
    expectOk(policy.check(agent('admin', true), 'REGISTER_AGENT'));
  });
});
