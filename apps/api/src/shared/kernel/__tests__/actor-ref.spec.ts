import { describe, expect, it } from 'vitest';
import { actorSummary, hasAtLeast, isGroupContact, isPrivacyOfficer, isProductRole, isScope, isTenantAdmin, isWorkingProductRole, knowledgeRoleIn, mayPublishBulletins, roleIn, SCOPES, WORKING_PRODUCT_ROLES } from '../actor-ref.js';
import type { ActorRef, ProductRole } from '../actor-ref.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

const anAgent = (memberships: AgentActor['memberships']): AgentActor => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId: 'agent-1',
  tenantAdmin: false,
  memberships,
  teamIds: ['team-1'],
});

describe('hasAtLeast', () => {
  it.each<[ProductRole, ProductRole, boolean]>([
    ['AGENT', 'AGENT', true],
    ['AGENT', 'SUPERVISOR', false],
    ['AGENT', 'PRODUCT_ADMIN', false],
    ['SUPERVISOR', 'AGENT', true],
    ['SUPERVISOR', 'SUPERVISOR', true],
    ['SUPERVISOR', 'PRODUCT_ADMIN', false],
    ['PRODUCT_ADMIN', 'AGENT', true],
    ['PRODUCT_ADMIN', 'SUPERVISOR', true],
    ['PRODUCT_ADMIN', 'PRODUCT_ADMIN', true],
    // ADR-0121: VIEWER is the least role, below AGENT; every role includes it
    ['VIEWER', 'VIEWER', true],
    ['VIEWER', 'AGENT', false],
    ['VIEWER', 'SUPERVISOR', false],
    ['VIEWER', 'PRODUCT_ADMIN', false],
    ['AGENT', 'VIEWER', true],
    ['SUPERVISOR', 'VIEWER', true],
    ['PRODUCT_ADMIN', 'VIEWER', true],
  ])('%s at least %s -> %s', (role, required, expected) => {
    expect(hasAtLeast(role, required)).toBe(expected);
  });
});

// ADR-0121: VIEWER is a product role, but never one that works tickets (a workflow edge or a time in status report cannot require it).
describe('product roles and working product roles', () => {
  it.each([
    ['VIEWER', true, false],
    ['AGENT', true, true],
    ['SUPERVISOR', true, true],
    ['PRODUCT_ADMIN', true, true],
    ['ROOT', false, false],
    ['viewer', false, false],
  ])('%s: product role %s, working role %s', (value, product, working) => {
    expect(isProductRole(value)).toBe(product);
    expect(isWorkingProductRole(value)).toBe(working);
  });

  it('lists the working roles from the least to the most privileged', () => {
    expect(WORKING_PRODUCT_ROLES).toEqual(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
  });
});

describe('roleIn', () => {
  const actor = anAgent([
    { productId: 'product-a', role: 'SUPERVISOR' },
    { productId: 'product-b', role: 'AGENT' },
  ]);

  it.each<[string, string, ProductRole | undefined]>([
    ['a product with a membership', 'product-a', 'SUPERVISOR'],
    ['another product with a membership', 'product-b', 'AGENT'],
    ['a product without membership', 'product-c', undefined],
  ])('for %s', (_, productId, expected) => {
    const role = roleIn(actor, productId);
    if (expected === undefined) {
      expect(role.isNone()).toBe(true);
    } else {
      expect(role.unwrap()).toBe(expected);
    }
  });

  it('is None for an agent without memberships', () => {
    expect(roleIn(anAgent([]), 'product-a').isNone()).toBe(true);
  });

  it('composes with hasAtLeast the way policies do', () => {
    const canAdmin = (productId: string) =>
      roleIn(actor, productId)
        .map((r) => hasAtLeast(r, 'PRODUCT_ADMIN'))
        .unwrapOr(false);
    expect(canAdmin('product-a')).toBe(false);
    expect(canAdmin('product-c')).toBe(false);
  });
});

describe('isTenantAdmin (ADR-0030: the administrator of the organization)', () => {
  it('is true for an agent with the mark and false for one without it', () => {
    const agent = (tenantAdmin: boolean): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'agent-1', tenantAdmin, memberships: [], teamIds: [] });
    expect(isTenantAdmin(agent(true))).toBe(true);
    expect(isTenantAdmin(agent(false))).toBe(false);
  });

  it('is false for every actor that is not an agent', () => {
    const others: ActorRef[] = [
      { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p', companyScope: false },
      { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p', apiKeyId: 'k', scopes: [] },
      { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' },
    ];
    for (const actor of others) expect(isTenantAdmin(actor)).toBe(false);
  });
});

describe('isPrivacyOfficer (ADR-0191 §2: «Responsable de privacidad» of the organization)', () => {
  const agent = (over: Partial<AgentActor>): AgentActor => ({ ...anAgent([]), ...over });

  it('is who holds the permission, and nobody by another role', () => {
    expect(isPrivacyOfficer(agent({ privacyOfficer: true }))).toBe(true);
    expect(isPrivacyOfficer(agent({ privacyOfficer: false }))).toBe(false);
    expect(isPrivacyOfficer(agent({ tenantAdmin: true, bulletinPublisher: true, memberships: [{ productId: 'p-1', role: 'PRODUCT_ADMIN' }] }))).toBe(false);
  });

  it('opens nothing else', () => {
    const officer = agent({ privacyOfficer: true });
    expect([isTenantAdmin(officer), mayPublishBulletins(officer), roleIn(officer, 'p-1').isSome()]).toEqual([false, false, false]);
  });
});

describe('mayPublishBulletins (ADR-0173 §9: the role «Publicador» of the organization)', () => {
  const agent = (over: Partial<AgentActor>): AgentActor => ({ ...anAgent([]), ...over });

  it.each<[string, ActorRef, boolean]>([
    ['who holds the role', agent({ bulletinPublisher: true }), true],
    ['the administrator of the organization', agent({ tenantAdmin: true }), true],
    ['an administrator of a product', anAgent([{ productId: 'p', role: 'PRODUCT_ADMIN' }]), false],
    ['an agent whose mark is off', agent({ bulletinPublisher: false }), false],
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: 'p', companyScope: false }, false],
    ['an API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: 'p', apiKeyId: 'k', scopes: [] }, false],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' }, false],
  ])('for %s', (_, actor, expected) => {
    expect(mayPublishBulletins(actor)).toBe(expected);
  });

  it('gives no role in any product, neither in Desk nor in Dojo', () => {
    const publisher = agent({ bulletinPublisher: true });
    expect(roleIn(publisher, 'p').isNone()).toBe(true);
    expect(knowledgeRoleIn(publisher, 'p').isNone()).toBe(true);
  });
});

describe('API key scopes (a closed set)', () => {
  it('are exactly the three documented ones, frozen', () => {
    expect([...SCOPES]).toEqual(['tickets:create', 'tickets:read', 'analytics:read']);
    expect(Object.isFrozen(SCOPES)).toBe(true);
  });

  it.each([['tickets:read', true], ['analytics:read', true], ['tickets:delete', false], ['*', false], ['', false], ['Tickets:Read', false]])('isScope(%j) is %s', (value, expected) => {
    expect(isScope(value)).toBe(expected);
  });
});

// ADR-0116 §2: a customer actor is scoped to the product of its widget or to the group of its widget, never both.
describe('isGroupContact', () => {
  const base = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'contact-1', companyScope: false } as const;

  it('tells a customer of a group from a customer of a product', () => {
    expect(isGroupContact({ ...base, groupId: 'group-1' })).toBe(true);
    expect(isGroupContact({ ...base, productId: 'product-1' })).toBe(false);
  });

  it('narrows the actor so the product is only read for a customer of a product', () => {
    const scopeOf = (actor: Extract<ActorRef, { type: 'CONTACT' }>): string => (isGroupContact(actor) ? `group ${actor.groupId}` : `product ${actor.productId}`);
    expect([scopeOf({ ...base, groupId: 'group-1' }), scopeOf({ ...base, productId: 'product-1' })]).toEqual(['group group-1', 'product product-1']);
  });
});

/** ADR-0126 §1, §3: an integration acts as its connection with one product; what events and the audit trail keep of it is its kind and the connection's id. */
describe('actorSummary of an INTEGRATION actor', () => {
  it('keeps the kind and the connection id, never the product or a name', () => {
    const integration: ActorRef = { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: '00000000-0000-7000-8000-0000000000a1', connectionId: '00000000-0000-7000-8000-00000000c0c1' };

    expect(actorSummary(integration)).toEqual({ type: 'INTEGRATION', id: '00000000-0000-7000-8000-00000000c0c1' });
    expect(isTenantAdmin(integration)).toBe(false);
  });

  it('keeps the connection of a monitoring tool too, which belongs to no product and publishes nothing (ADR-0173 §6)', () => {
    const monitoring: ActorRef = { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: '00000000-0000-7000-8000-00000000c0c2' };

    expect(actorSummary(monitoring)).toEqual({ type: 'INTEGRATION', id: '00000000-0000-7000-8000-00000000c0c2' });
    expect([isTenantAdmin(monitoring), mayPublishBulletins(monitoring)]).toEqual([false, false]);
  });
});

// ADR-0170 §9: the roles of Dojo are a list of their own, so no rule of the tickets (which all read `memberships`) ever sees them.
describe('knowledgeRoleIn', () => {
  const base = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, teamIds: [] } as const;

  it('finds the Dojo role of the agent in the product, and only there', () => {
    const actor = { ...base, memberships: [], knowledgeMemberships: [{ productId: 'p-1', role: 'AUTHOR' as const }] };
    expect(knowledgeRoleIn(actor, 'p-1').unwrap()).toBe('AUTHOR');
    expect(knowledgeRoleIn(actor, 'p-2').isNone()).toBe(true);
  });

  it('is None for an actor that carries no Dojo role, whatever its Desk role: absent means none', () => {
    expect(knowledgeRoleIn({ ...base, memberships: [{ productId: 'p-1', role: 'PRODUCT_ADMIN' }] }, 'p-1').isNone()).toBe(true);
  });

  it('is never a Desk role: `roleIn` does not see it', () => {
    expect(roleIn({ ...base, memberships: [], knowledgeMemberships: [{ productId: 'p-1', role: 'EDITOR' }] }, 'p-1').isNone()).toBe(true);
  });
});
