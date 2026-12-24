import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductRepository } from '../domain/product.repository.js';
import { PRODUCT_USAGE_LIMIT, relationsOf } from './delete-product.js';
import type { DeleteProductReferences } from './delete-product.js';
import { aliasCountOfProduct } from './group-alias-cascade.js';
import { PRODUCT_DATA_KINDS } from './ports/product-data-eraser.js';
import type { ProductDataKind } from './ports/product-data-eraser.js';
import type { ProductMember, ProductMemberReader } from './ports/product-member.reader.js';
import type { ProductCreationPolicy } from './product-creation.policy.js';

export interface GetProductUsagesQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly productId: string;
}

interface CappedCount {
  readonly count: number;
  readonly capped: boolean;
}

export interface ProductUsages {
  readonly productId: string;
  /** Whether the product is active: an active product is not deleted (`PRODUCT_ACTIVE`), so the panel asks to deactivate it first. */
  readonly active: boolean;
  /** Tickets that have the product, any state: they block a delete. `count` stops at `PRODUCT_USAGE_LIMIT`; `capped` says there are more. */
  readonly tickets: CappedCount;
  /** Escalations of its tickets or that reach one of its teams: they block a delete. Capped like the tickets. */
  readonly escalations: CappedCount;
  /** What a delete takes with it, every kind, counts only (no title, name or address: golden rule 7). */
  readonly toDelete: Readonly<Record<ProductDataKind, number>>;
  /** ADR-0116 §10: how many aliases of the product groups point at it; a delete removes them as the product leaves its groups. */
  readonly groupAliases: number;
  /** The agents that hold a role in the product: they stay, without it. */
  readonly agentsLosingRole: readonly ProductMember[];
}

export type GetProductUsagesError = ProductAdministrationNotAllowedError | ProductNotFoundError;

const capped = (count: number): CappedCount => ({ count: Math.min(count, PRODUCT_USAGE_LIMIT), capped: count > PRODUCT_USAGE_LIMIT });

/**
 * ADR-0115 §3: where a product is used, for the delete dialog: the tickets and escalations that block a delete, and how much of each kind a delete takes with it
 * (asked of the same erasers `DeleteProduct` runs). The tenant admin only, like deleting it; policy first.
 */
export class GetProductUsages {
  constructor(
    private readonly products: ProductRepository,
    private readonly references: DeleteProductReferences,
    private readonly members: Pick<ProductMemberReader, 'listWithAnyRole'>,
    private readonly policy: ProductCreationPolicy,
  ) {}

  async execute(query: GetProductUsagesQuery): Promise<Result<ProductUsages, GetProductUsagesError>> {
    const allowed = this.policy.check(query.actor);
    if (allowed.isErr()) return allowed;
    const productId = canonicalUuid(query.productId);
    if (productId === undefined) return Err(new ProductNotFoundError('unknown'));
    const found = await this.products.findById(productId);
    if (found.isNone()) return Err(new ProductNotFoundError(productId));
    const target = { tenantId: query.actor.tenantId, productId };
    const [relations, counts, agentsLosingRole, groupAliases] = await Promise.all([
      relationsOf(this.references, productId, PRODUCT_USAGE_LIMIT + 1),
      Promise.all(this.references.erasers.all().map((eraser) => eraser.count(target))),
      this.members.listWithAnyRole(productId),
      aliasCountOfProduct(this.references.groups, productId),
    ]);
    const toDelete = Object.fromEntries(PRODUCT_DATA_KINDS.map((kind) => [kind, counts.reduce((sum, of) => sum + (of[kind] ?? 0), 0)])) as Record<ProductDataKind, number>;
    return Ok({ productId, active: found.unwrap().active, tickets: capped(relations.tickets), escalations: capped(relations.escalations), toDelete, groupAliases, agentsLosingRole });
  }
}
