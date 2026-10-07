import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalog } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';

/** `Option` to `Result`: every product is born with its catalog (`CreateProduct` seeds it), so no catalog means no such product. */
export async function loadStatusCatalog(catalogs: StatusCatalogRepository, productId: string): Promise<Result<StatusCatalog, ProductNotFoundError>> {
  const id = canonicalUuid(productId); // a value that is not an id is no product: the store would throw on it, and the error does not repeat it
  const found = id === undefined ? undefined : await catalogs.findByProduct(id);
  return found?.isSome() === true ? Ok(found.unwrap()) : Err(new ProductNotFoundError(id ?? 'unknown'));
}
