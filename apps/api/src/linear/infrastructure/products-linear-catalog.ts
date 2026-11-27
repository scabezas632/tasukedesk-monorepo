import type { ProductRepository } from '../../products/domain/product.repository.js';
import type { StatusCatalogRepository } from '../../products/domain/status-catalog.repository.js';
import type { LinearProductCatalog } from '../application/ports/linear-product-catalog.js';

/** `LinearProductCatalog` over the products context's stores (as `ProductsSlackTargetDirectory`): the products and status catalogs of the organization in context. */
export class ProductsLinearCatalog implements LinearProductCatalog {
  constructor(
    private readonly products: Pick<ProductRepository, 'findById'>,
    private readonly catalogs: Pick<StatusCatalogRepository, 'findByProduct'>,
  ) {}

  /** `productId` is canonical (the use case canonicalizes it first). */
  async productExists(productId: string): Promise<boolean> {
    return (await this.products.findById(productId)).isSome();
  }

  async activeStatusIdsOf(productId: string): Promise<readonly string[]> {
    const catalog = await this.catalogs.findByProduct(productId);
    return catalog.isSome() ? catalog.unwrap().toSnapshot().statuses.filter((status) => !status.archived).map((status) => status.id) : [];
  }
}
