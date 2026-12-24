import type { KnowledgeProduct, KnowledgeProductDirectory } from '../../knowledge/application/ports/knowledge-product.directory.js';
import type { ProductReader } from '../application/ports/product.reader.js';

/** Implements the knowledge port (ADR-0170 §9): the name of a product and whether it is active, and nothing else of its configuration. */
export class ProductsKnowledgeProductDirectory implements KnowledgeProductDirectory {
  constructor(private readonly products: ProductReader) {}

  async findMany(productIds: readonly string[]): Promise<readonly KnowledgeProduct[]> {
    const rows = await this.products.page({ productIds, limit: productIds.length });
    return rows.map(({ id, name, active }) => ({ id, name, active }));
  }
}
