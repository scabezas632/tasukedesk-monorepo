import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { TagColor } from '../domain/tag-catalog.js';
import type { TagCatalogRepository } from '../domain/tag-catalog.repository.js';
import type { ProductMemberReadPolicy } from './product-member-read.policy.js';

export interface ListTagsQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

export interface TagRow {
  readonly id: string;
  readonly productId: string;
  readonly name: string;
  readonly color: TagColor | null;
  readonly archived: boolean;
}

/**
 * The whole tag catalog of a product, archived tags included, in the order they were added (ADR-0091 §1): configuration of the product, read by everybody who
 * holds a role in it (ADR-0038), like the status catalog. Not paged: the catalog is one bounded document. The policy decides before anything is read.
 */
export class ListTags {
  constructor(
    private readonly catalogs: TagCatalogRepository,
    private readonly policy: ProductMemberReadPolicy,
  ) {}

  async execute(query: ListTagsQuery): Promise<Result<{ items: readonly TagRow[] }, ProductAdministrationNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    const allowed = this.policy.check(query.actor, productId);
    if (allowed.isErr()) return allowed;
    const found = await this.catalogs.findByProduct(productId);
    const items = found.isSome() ? found.unwrap().tags().map((t) => ({ ...t, productId })) : [];
    return Ok({ items });
  }
}
