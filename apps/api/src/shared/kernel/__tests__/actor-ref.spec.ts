import { describe, expect, it } from 'vitest';
import { hasAtLeast, isGroupContact, isScope, isTenantAdmin, roleIn, SCOPES } from '../actor-ref.js';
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
  ])('%s at least %s -> %s', (role, required, expected) => {
    expect(hasAtLeast(role, required)).toBe(expected);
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
