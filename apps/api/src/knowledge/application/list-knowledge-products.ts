import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeAccess, KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { KnowledgeProduct, KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

export interface KnowledgeProductView extends KnowledgeProduct {
  readonly access: KnowledgeAccess;
  /** «Nombre de la academia» (§8); `null` without one, and then it gives no certificate (§7). Whoever edits has to know, and reads no settings. */
  readonly academyName: string | null;
}

/** What an agent opens in Dojo. */
export interface KnowledgeProducts {
  readonly items: readonly KnowledgeProductView[];
  /** Whether this installation keeps videos (ADR-0170 §1): without a store for them, nobody is offered to upload one. */
  readonly videos: boolean;
  /** Whether it has a service that writes their subtitles (ADR-0179 §7): without one, nobody is offered to have them written. */
  readonly captionGenerator: boolean;
}

/**
 * The products an agent opens in Dojo, by name, with what they may do in each (ADR-0170 §9). A read of its own because somebody with only a Dojo role reads nothing of the
 * product's configuration in Desk. No refusal: whoever has no role gets no product. As many rows as roles, so there is no page.
 */
export class ListKnowledgeProducts {
  constructor(
    private readonly products: KnowledgeProductDirectory,
    private readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames'>,
    private readonly policy: KnowledgeAccessPolicy,
    private readonly installation: Pick<KnowledgeProducts, 'videos' | 'captionGenerator'>,
  ) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<KnowledgeProducts> {
    const allowed = new Map(this.policy.productsOf(actor).map(({ productId, access }) => [productId, access]));
    const productIds = [...allowed.keys()];
    const [found, names] = productIds.length === 0 ? [[], new Map<string, string>()] : await Promise.all([this.products.findMany(productIds), this.settings.academyNames(productIds)]);
    const items = found
      .flatMap((product) => {
        const access = allowed.get(product.id);
        return access === undefined ? [] : [{ ...product, access, academyName: names.get(product.id) ?? null }];
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    return { items, ...this.installation };
  }
}
