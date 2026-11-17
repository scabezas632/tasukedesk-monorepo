import type { StatusCatalogRepository } from '../../../products/domain/status-catalog.repository.js';
import type { StatusNamesLookup } from '../../application/ports/status-names.lookup.js';

/** ADR-0114 §6: the current names of the statuses of a product, archived ones included, read from its catalog through the products repository. */
export class ProductsStatusNamesReader implements StatusNamesLookup {
  constructor(private readonly catalogs: Pick<StatusCatalogRepository, 'findByProduct'>) {}

  async namesOf(productId: string): Promise<ReadonlyMap<string, string>> {
    const catalog = await this.catalogs.findByProduct(productId);
    if (catalog.isNone()) return new Map();
    return new Map(catalog.unwrap().toSnapshot().statuses.map((status) => [status.id, status.name]));
  }
}
