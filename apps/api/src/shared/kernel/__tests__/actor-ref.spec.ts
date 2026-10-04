import { describe, expect, it } from 'vitest';
import { hasAtLeast, roleIn } from '../actor-ref.js';
import type { ActorRef, ProductRole } from '../actor-ref.js';

type AgentActor = Extract<ActorRef, { type: 'AGENT' }>;

const anAgent = (memberships: AgentActor['memberships']): AgentActor => ({
  type: 'AGENT',
  agentId: 'agent-1',
  platformAdmin: false,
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
