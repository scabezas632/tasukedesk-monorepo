import { knowledgeRoleIn, roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';

/**
 * What an agent may do with the articles of a product, each including the one before: read what is published, write drafts, publish and archive, administer. `READER` is anybody
 * with another role in Desk, who hands articles to customers.
 */
export type KnowledgeAccess = 'READER' | 'AUTHOR' | 'EDITOR' | 'ADMIN';

const RANK: Readonly<Record<KnowledgeAccess, number>> = { READER: 0, AUTHOR: 1, EDITOR: 2, ADMIN: 3 };

export interface KnowledgeProductAccess {
  readonly productId: string;
  readonly access: KnowledgeAccess;
}

/**
 * Pure (ADR-0170 §9): who opens Dojo in a product. There is one role per application and product, and a Desk PRODUCT_ADMIN counts for both. The mark of the organization's
 * administrator alone opens no product, as in Desk (ADR-0017). Roles come from Tasuke, never from a token (golden rule 9).
 */
export class KnowledgeAccessPolicy {
  accessIn(actor: ActorRef, productId: string): Option<KnowledgeAccess> {
    if (actor.type !== 'AGENT') return None;
    const desk = roleIn(actor, productId);
    if (desk.isSome() && desk.unwrap() === 'PRODUCT_ADMIN') return Some('ADMIN');
    const dojo = knowledgeRoleIn(actor, productId);
    if (dojo.isSome()) return Some(dojo.unwrap());
    return desk.isSome() ? Some('READER') : None;
  }

  /** Whether the actor may do at least what `needed` does with the articles of the product. */
  allows(actor: ActorRef, productId: string, needed: KnowledgeAccess): boolean {
    return this.accessIn(actor, productId).map((access) => RANK[access] >= RANK[needed]).unwrapOr(false);
  }

  /** The products the agent opens in Dojo, each once. */
  productsOf(actor: ActorRef): readonly KnowledgeProductAccess[] {
    if (actor.type !== 'AGENT') return [];
    const productIds = new Set([...actor.memberships, ...(actor.knowledgeMemberships ?? [])].map((membership) => membership.productId));
    return [...productIds].flatMap((productId) => {
      const access = this.accessIn(actor, productId);
      return access.isSome() ? [{ productId, access: access.unwrap() }] : [];
    });
  }
}
