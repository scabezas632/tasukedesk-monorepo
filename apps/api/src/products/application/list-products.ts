import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ProductAdministrationNotAllowedError } from '../domain/product.errors.js';
import type { ProductReader, ProductRow } from './ports/product.reader.js';
import type { ProductReadPolicy } from './product-read.policy.js';

export interface ListProductsQuery {
  readonly actor: ActorRef;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface ProductPage {
  readonly items: readonly ProductRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListProductsError = ProductAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The products the actor may read (`ProductReadPolicy`), newest first, a page at a time (docs/04 "Administración de la configuración"): every product for a platform admin,
 * the products where it holds a role for any other agent (ADR-0038), with how a product verifies its customers only in those it administers. The policy decides before anything is read, an agent that runs nothing gets an empty page without the store being asked, and the
 * pages are keyset pages on the id, which no write changes. It writes nothing.
 */
export class ListProducts {
  constructor(
    private readonly reader: ProductReader,
    private readonly policy: ProductReadPolicy,
  ) {}

  async execute(query: ListProductsQuery): Promise<Result<ProductPage, ListProductsError>> {
    const scope = this.policy.scopeOf(query.actor);
    if (scope.isErr()) return scope;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const allowed = scope.unwrap();
    if (!allowed.all && allowed.productIds.length === 0) return Ok({ items: [], nextCursor: null });

    const rows = await this.reader.page({
      limit: bounds.limit + 1,
      ...(bounds.after === undefined ? {} : { after: bounds.after }),
      ...(allowed.all ? {} : { productIds: allowed.productIds }),
    });
    const page = pageOf(rows, bounds.limit);
    return Ok({ items: page.items.map((row) => (this.policy.readsCustomerIdentity(query.actor, row.id) ? row : { ...row, customerIdentity: null })), nextCursor: page.nextCursor });
  }
}
