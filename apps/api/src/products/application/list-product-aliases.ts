import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { TopicTreeRepository } from '../domain/topic-tree.repository.js';
import { aliasViewsOf } from './product-group-administration.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface ListProductAliasesQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

/** An alias that points at the product, as its agents read it: never its topic or its product (the product is the one asked about). */
export interface ProductAliasRow {
  readonly id: string;
  /** Free text of the administrator: never in events or logs. */
  readonly label: string;
  readonly groupId: string;
  readonly groupName: string;
  /** ADR-0116 §10: whether the group's widget offers it now (its product active, its level-1 topic active). */
  readonly available: boolean;
}

/**
 * ADR-0116 §14, §15 (`GET /v1/products/:productId/aliases`): the aliases of every group that point at the product, for its rule editor (the `ALIAS` condition offers
 * only these) and its report filters (by group and by alias). Configuration of the product, read by everybody who holds a role in it (ADR-0038), like its topics: the
 * policy decides before anything is read. Unavailable aliases are kept and flagged (a rule may still name one). Group by group, oldest first, each in its order.
 */
export class ListProductAliases {
  constructor(
    private readonly groups: ProductGroupRepository,
    private readonly products: ProductRepository,
    private readonly trees: TopicTreeRepository,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: ListProductAliasesQuery): Promise<Result<{ items: readonly ProductAliasRow[] }, ProductAdministrationNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const pointing = (await this.groups.findAll()).filter((group) => group.aliases.some((alias) => alias.productId === productId));
    const items: ProductAliasRow[] = [];
    for (const group of pointing) {
      const views = await aliasViewsOf(group, this.products, this.trees);
      for (const alias of views) {
        if (alias.productId === productId) items.push({ id: alias.id, label: alias.label, groupId: group.id, groupName: group.name, available: alias.available });
      }
    }
    return Ok({ items });
  }
}
