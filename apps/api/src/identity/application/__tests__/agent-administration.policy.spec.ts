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
  // The types forbid a missing target; these tests go around them on purpose, as a careless caller could.
  const check = policy.check.bind(policy) as (actor: ActorRef, action: AdministrationAction, target?: string) => ReturnType<typeof policy.check>;

  describe.each(ADMINISTRATION_ACTIONS)('%s', (action) => {
    it('is allowed for a platform admin acting on another agent', () => {
      expectOk(check(agent('admin', true), action, OTHER));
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
      expect(expectErr(check(actor, action, OTHER), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
    });
  });

  it.each(SELF_ACTIONS)('bans %s on oneself, even for a platform admin', (action) => {
    expectErr(check(agent('admin', true), action, 'admin'), SelfAdministrationNotAllowedError);
  });

  it.each(SELF_ACTIONS)('fails closed on %s when the target is missing: the self check cannot be skipped', (action) => {
    expectErr(check(agent('admin', true), action), SelfAdministrationNotAllowedError);
    expectErr(check(agent('admin', true), action, ''), SelfAdministrationNotAllowedError);
  });

  it.each(SELF_ACTIONS)('bans %s on oneself when the id is spelled in another case or with spaces', (action) => {
    const self = '0192F4C2-7A10-7C3B-8D4E-5F6A7B8C9D0E';
    expectErr(check(agent(self.toLowerCase(), true), action, self), SelfAdministrationNotAllowedError);
    expectErr(check(agent(self, true), action, ` ${self.toLowerCase()} `), SelfAdministrationNotAllowedError);
  });

  it('still lets a platform admin link another identity to itself (it adds no privilege)', () => {
    expectOk(check(agent('admin', true), 'LINK_IDENTITY', 'admin'));
  });

  it('reports a missing platform admin mark before the self check, so a non-admin learns nothing about targets', () => {
    expectErr(check(agent('a', false), 'SET_PLATFORM_ADMIN', 'a'), InsufficientRoleError);
  });

  it('registering has no target agent yet', () => {
    expectOk(check(agent('admin', true), 'REGISTER_AGENT'));
  });

  // Reading the agents is platform administration too (ADR-0017: only PLATFORM_ADMIN manages them). Whether a PRODUCT_ADMIN may read the agents of their own product
  // is not settled by the docs, so it is refused here like any other administration of agents.
  describe('reading the agents', () => {
    it('is part of the administration: listing has no target, viewing names one', () => {
      expect(ADMINISTRATION_ACTIONS).toEqual(expect.arrayContaining(['LIST_AGENTS', 'VIEW_AGENT']));
      expectOk(check(agent('admin', true), 'LIST_AGENTS'));
      expectOk(check(agent('admin', true), 'VIEW_AGENT', OTHER));
    });

    it('is not banned on oneself: a read adds no privilege', () => {
      expectOk(check(agent('admin', true), 'VIEW_AGENT', 'admin'));
      expect(SELF_ACTIONS).not.toContain('VIEW_AGENT');
    });

    it.each(['LIST_AGENTS', 'VIEW_AGENT'] as const)('refuses %s to a PRODUCT_ADMIN, whatever the product', (action) => {
      expect(expectErr(check(agent('a', false, 'PRODUCT_ADMIN'), action, OTHER), InsufficientRoleError).required).toBe('PLATFORM_ADMIN');
    });
  });
});
