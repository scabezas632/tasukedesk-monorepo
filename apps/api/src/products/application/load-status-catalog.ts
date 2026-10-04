import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { ProductNotFoundError } from '../domain/product.errors.js';
import type { StatusCatalog } from '../domain/status-catalog.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';

/** `Option` to `Result`: every product is born with its catalog (`CreateProduct` seeds it), so no catalog means no such product. */
export async function loadStatusCatalog(catalogs: StatusCatalogRepository, productId: string): Promise<Result<StatusCatalog, ProductNotFoundError>> {
  const found = await catalogs.findByProduct(productId);
  return found.isSome() ? Ok(found.unwrap()) : Err(new ProductNotFoundError(productId));
}
