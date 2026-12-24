import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, KnowledgeRole, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';
const policy = new KnowledgeAccessPolicy();

const agent = (desk: ProductRole | null, dojo: KnowledgeRole | null, tenantAdmin = false): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin, teamIds: [],
  memberships: desk === null ? [] : [{ productId: PRODUCT, role: desk }],
  ...(dojo === null ? {} : { knowledgeMemberships: [{ productId: PRODUCT, role: dojo }] }),
});

// ADR-0170 §9: one role per application and product. A Desk PRODUCT_ADMIN administers both; any other Desk role reads the articles; a Dojo role writes them.
describe('KnowledgeAccessPolicy (what an agent may do with the articles of a product)', () => {
  it.each<[ProductRole | null, KnowledgeRole | null, string | null]>([
    [null, null, null],
    ['VIEWER', null, 'READER'],
    ['AGENT', null, 'READER'],
    ['SUPERVISOR', null, 'READER'],
    ['PRODUCT_ADMIN', null, 'ADMIN'],
    [null, 'AUTHOR', 'AUTHOR'],
    [null, 'EDITOR', 'EDITOR'],
    ['VIEWER', 'AUTHOR', 'AUTHOR'],
    ['AGENT', 'EDITOR', 'EDITOR'],
    ['PRODUCT_ADMIN', 'AUTHOR', 'ADMIN'],
  ])('Desk %s and Dojo %s: %s', (desk, dojo, access) => {
    const answer = policy.accessIn(agent(desk, dojo), PRODUCT);
    expect(answer.isSome() ? answer.unwrap() : null).toBe(access);
    expect(policy.accessIn(agent(desk, dojo), OTHER).isNone()).toBe(true);
  });

  it('gives nothing for the mark of the organization administrator alone, as in Desk', () => {
    expect(policy.accessIn(agent(null, null, true), PRODUCT).isNone()).toBe(true);
    expect(policy.productsOf(agent(null, null, true))).toEqual([]);
  });

  it('gives nothing to a customer, a product key or the system', () => {
    const others: ActorRef[] = [
      { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: 'c', productId: PRODUCT, companyScope: false },
      { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: 'k', scopes: ['tickets:read'] },
      { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' },
    ];
    for (const actor of others) expect([policy.accessIn(actor, PRODUCT).isNone(), policy.productsOf(actor)]).toEqual([true, []]);
  });

  it('names each product once, with a role in either application or in both', () => {
    const actor: ActorRef = {
      type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, teamIds: [],
      memberships: [{ productId: PRODUCT, role: 'AGENT' }],
      knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }, { productId: OTHER, role: 'AUTHOR' }],
    };
    expect(policy.productsOf(actor)).toEqual([{ productId: PRODUCT, access: 'EDITOR' }, { productId: OTHER, access: 'AUTHOR' }]);
  });
});
