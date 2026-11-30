import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearProductLink } from './linear-product-link.js';

/** The most links `list` answers: an organization has far fewer products. */
export const LINEAR_PRODUCT_LINKS_MAX = 500;

/** `linear_product_links` (ADR-0124 §1): the Linear link of each product of the organization of the context, one per product. */
export interface LinearProductLinkRepository {
  findByProduct(productId: string): Promise<Option<LinearProductLink>>;
  /** The organization's links, at most `LINEAR_PRODUCT_LINKS_MAX` (far more than an organization's products), for its administrator's overview. */
  list(): Promise<readonly LinearProductLink[]>;
  /**
   * Writes the link with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second link of the same product (a
   * unique index on the organization and the product), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(link: LinearProductLink): Promise<Result<void, ConcurrencyError>>;
  /** Deletes the link with its recorded events (its `unlink`), conditional on its version: a stale delete is `Err(ConcurrencyError)` and writes nothing. */
  delete(link: LinearProductLink): Promise<Result<void, ConcurrencyError>>;
}
