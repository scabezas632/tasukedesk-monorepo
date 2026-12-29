import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';
import { ListKnowledgeProducts } from '../list-knowledge-products.js';
import type { KnowledgeProduct } from '../ports/knowledge-product.directory.js';

const A = '00000000-0000-7000-8000-0000000000aa';
const B = '00000000-0000-7000-8000-0000000000bb';
const GONE = '00000000-0000-7000-8000-0000000000cc';
const stored: KnowledgeProduct[] = [{ id: A, name: 'Mesa de ayuda', active: true }, { id: B, name: 'Bodega', active: false }];

const setup = () => {
  const asked: Array<readonly string[]> = [];
  const products = { findMany: (ids: readonly string[]) => Promise.resolve((asked.push(ids), stored.filter((product) => ids.includes(product.id)))) };
  const settings = { academyNames: (ids: readonly string[]) => Promise.resolve(new Map([[A, 'Academia de la mesa'], [GONE, 'Perdida']].filter(([id]) => ids.includes(id ?? '')) as Array<[string, string]>)) };
  return { asked, list: new ListKnowledgeProducts(products, settings, new KnowledgeAccessPolicy(), { videos: true, captionGenerator: false }) };
};

describe('ListKnowledgeProducts (the products an agent opens in Dojo)', () => {
  it('answers the products of either application by name, with what the agent may do in each and what its academy is called, and drops one that no longer exists', async () => {
    const { asked, list } = setup();
    const actor: ActorRef = {
      type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: false, teamIds: [],
      memberships: [{ productId: A, role: 'AGENT' }], knowledgeMemberships: [{ productId: B, role: 'EDITOR' }, { productId: GONE, role: 'AUTHOR' }],
    };
    expect(await list.execute({ actor })).toEqual({
      items: [
        { id: B, name: 'Bodega', active: false, access: 'EDITOR', academyName: null },
        { id: A, name: 'Mesa de ayuda', active: true, access: 'READER', academyName: 'Academia de la mesa' },
      ],
      videos: true,
      captionGenerator: false,
    });
    expect(asked).toEqual([[A, B, GONE]]);
  });

  it('answers nothing, and asks nothing, for an agent without a role: the organization administrator alone included', async () => {
    const { asked, list } = setup();
    expect(await list.execute({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: 'a', tenantAdmin: true, memberships: [], teamIds: [] } })).toEqual({ items: [], videos: true, captionGenerator: false });
    expect(asked).toEqual([]);
  });
});
