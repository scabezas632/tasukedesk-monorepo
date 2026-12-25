import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { KnowledgeAccess, KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProduct, KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

export interface KnowledgeProductView extends KnowledgeProduct {
  readonly access: KnowledgeAccess;
}

/** What an agent opens in Dojo. */
export interface KnowledgeProducts {
  readonly items: readonly KnowledgeProductView[];
  /** Whether this installation keeps videos (ADR-0170 §1): without a store for them, nobody is offered to upload one. */
  readonly videos: boolean;
}

/**
 * The products an agent opens in Dojo, by name, with what they may do in each (ADR-0170 §9). A read of its own because somebody with only a Dojo role reads nothing of the
 * product's configuration in Desk. No refusal: whoever has no role gets no product. As many rows as roles, so there is no page.
 */
export class ListKnowledgeProducts {
  constructor(
    private readonly products: KnowledgeProductDirectory,
    private readonly policy: KnowledgeAccessPolicy,
    private readonly videos: boolean,
  ) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<KnowledgeProducts> {
    const allowed = new Map(this.policy.productsOf(actor).map(({ productId, access }) => [productId, access]));
    const found = allowed.size === 0 ? [] : await this.products.findMany([...allowed.keys()]);
    const items = found
      .flatMap((product) => {
        const access = allowed.get(product.id);
        return access === undefined ? [] : [{ ...product, access }];
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { items, videos: this.videos };
  }
}
