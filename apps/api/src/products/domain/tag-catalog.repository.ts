import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TagCatalog } from './tag-catalog.js';

export interface TagCatalogRepository {
  /** The catalog of a product (its id is the product's): `None` for a product that never had a tag. */
  findByProduct(productId: string): Promise<Option<TagCatalog>>;
  /** The catalog that holds that tag: a tag is renamed, recolored, archived and restored by its own id, which derives its product. */
  findByTag(tagId: string): Promise<Option<TagCatalog>>;
  /** Aggregate + outbox rows, one transaction. `Err(ConcurrencyError)` on a stale write or a second creation of a product's catalog. */
  save(catalog: TagCatalog): Promise<Result<void, ConcurrencyError>>;
}
