import { describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { InsufficientRoleError, SelfAdministrationNotAllowedError } from '../../domain/identity.errors.js';
import { ADMINISTRATION_ACTIONS, AgentAdministrationPolicy } from '../agent-administration.policy.js';
import type { AdministrationAction } from '../agent-administration.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const agent = (agentId: string, tenantAdmin: boolean, role?: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN'): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin,
  memberships: role === undefined ? [] : [{ productId: 'p-1', role }],
  teamIds: [],
});
const OTHER = 'target-agent';
const SELF_ACTIONS: readonly AdministrationAction[] = ['GRANT_PRODUCT_ROLE', 'REVOKE_PRODUCT_ROLE', 'GRANT_KNOWLEDGE_ROLE', 'REVOKE_KNOWLEDGE_ROLE', 'GRANT_BULLETIN_PUBLISHER', 'REVOKE_BULLETIN_PUBLISHER', 'GRANT_PRIVACY_OFFICER', 'REVOKE_PRIVACY_OFFICER', 'SET_TENANT_ADMIN', 'DEACTIVATE_AGENT', 'REACTIVATE_AGENT'];

describe('AgentAdministrationPolicy (role x action)', () => {
  const policy = new AgentAdministrationPolicy();

  it('administers reactivation as it administers deactivation (product-owner decision of 2026-10-16)', () => {
    expect(ADMINISTRATION_ACTIONS).toContain('REACTIVATE_AGENT');
  });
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
      ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p-1', companyScope: false }],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p-1', apiKeyId: 'k', scopes: ['tickets:create'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('is denied for %s', (_, actor) => {
      expect(expectErr(check(actor, action, OTHER), InsufficientRoleError).required).toBe('TENANT_ADMIN');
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

  // ADR-0069 §1: inviting is linking deferred, so it follows LINK_IDENTITY: tenant admins only, and an invitation to oneself adds no privilege.
  it('administers invitations as it administers a link, also on oneself', () => {
    expect(ADMINISTRATION_ACTIONS).toContain('INVITE_IDENTITY');
    expectOk(check(agent('admin', true), 'INVITE_IDENTITY', 'admin'));
  });

  it('reports a missing platform admin mark before the self check, so a non-admin learns nothing about targets', () => {
    expectErr(check(agent('a', false), 'SET_TENANT_ADMIN', 'a'), InsufficientRoleError);
  });

  it('registering has no target agent yet', () => {
    expectOk(check(agent('admin', true), 'REGISTER_AGENT'));
  });

  // Reading the agents (ADR-0036) is not an administration action: a PLATFORM_ADMIN reads them all, a PRODUCT_ADMIN reads those that hold a role in a product they administer.
  describe('reading the agents (readScope)', () => {
    const P1 = '00000000-0000-7000-8000-0000000000a1';
    const P2 = '00000000-0000-7000-8000-0000000000a2';
    const row = (memberships: Array<{ productId: string; role: 'AGENT' | 'SUPERVISOR' | 'PRODUCT_ADMIN' }>, knowledgeMemberships: Array<{ productId: string; role: 'AUTHOR' | 'EDITOR' }> = []) => ({ id: 'x', displayName: 'X', active: true, tenantAdmin: false, bulletinPublisher: false, privacyOfficer: false, memberships, knowledgeMemberships, identities: [], avatar: null });
    const productAdmin = (...productIds: string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'pa', tenantAdmin: false, memberships: productIds.map((productId) => ({ productId, role: 'PRODUCT_ADMIN' as const })), teamIds: [] });

    it('is not an administration action any more, and it is no self-administration: a read adds no privilege', () => {
      expect(ADMINISTRATION_ACTIONS).not.toContain('LIST_AGENTS');
      expect(ADMINISTRATION_ACTIONS).not.toContain('VIEW_AGENT');
    });

    it('lets a platform admin read everything, unrestricted', () => {
      const scope = expectOk(policy.readScope(agent('admin', true)));
      expect([scope.unrestricted, scope.covers(P1), scope.sees(row([]))]).toEqual([true, true, true]);
      expect(scope.view(row([{ productId: P2, role: 'AGENT' }])).memberships).toEqual([{ productId: P2, role: 'AGENT' }]);
    });

    it('lets a PRODUCT_ADMIN read the agents of the products they administer, and only the roles in those products', () => {
      const scope = expectOk(policy.readScope(productAdmin(P1)));
      expect([scope.unrestricted, scope.covers(P1), scope.covers(P1.toUpperCase()), scope.covers(P2)]).toEqual([false, true, true, false]);
      const both = row([{ productId: P1, role: 'AGENT' }, { productId: P2, role: 'SUPERVISOR' }]);
      expect([scope.sees(both), scope.sees(row([{ productId: P2, role: 'AGENT' }])), scope.sees(row([]))]).toEqual([true, false, false]);
      expect(scope.view(both).memberships).toEqual([{ productId: P1, role: 'AGENT' }]);
    });

    // ADR-0170 §9: «Administrador del producto» counts for both applications, so who only writes articles in the product is theirs to see too.
    it('lets a PRODUCT_ADMIN read who holds only a Dojo role in their product, and only the Dojo roles in it', () => {
      const scope = expectOk(policy.readScope(productAdmin(P1)));
      const writer = row([], [{ productId: P1, role: 'AUTHOR' }, { productId: P2, role: 'EDITOR' }]);
      expect([scope.sees(writer), scope.sees(row([], [{ productId: P2, role: 'EDITOR' }]))]).toEqual([true, false]);
      expect(scope.view(writer)).toMatchObject({ memberships: [], knowledgeMemberships: [{ productId: P1, role: 'AUTHOR' }] });
    });

    it('gives nothing to read to a Dojo role: it administers nobody', () => {
      const editor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'e', tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: P1, role: 'EDITOR' }], teamIds: [] };
      expectErr(policy.readScope(editor), InsufficientRoleError);
    });

    it('does not take a role in the product to be the administration of it: only PRODUCT_ADMIN counts', () => {
      expect(expectErr(policy.readScope({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, memberships: [{ productId: P1, role: 'SUPERVISOR' }], teamIds: [] }), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
    });

    it.each<[string, ActorRef]>([
      ['an agent without any role', agent('a', false)],
      ['an AGENT', agent('a', false, 'AGENT')],
      ['a SUPERVISOR', agent('a', false, 'SUPERVISOR')],
      ['a contact', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p-1', companyScope: false }],
      ['a service', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p-1', apiKeyId: 'k', scopes: ['tickets:read'] }],
      ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }],
    ])('refuses %s', (_, actor) => {
      expect(expectErr(policy.readScope(actor), InsufficientRoleError).required).toBe('PRODUCT_ADMIN');
    });
  });
});
