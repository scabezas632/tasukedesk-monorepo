import type { AfterProductErasure, ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../products/application/ports/product-data-eraser.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './persistence/article.schema.js';

/** Implements the products port `ProductDataEraser` (ADR-0115 §3) for the academy: the articles of a product, archived ones included, with every version that was published. */
export class KnowledgeProductEraser implements ProductDataEraser {
  readonly name = 'knowledge';

  constructor(
    private readonly articles: TenantScopedCollection<ArticleDoc>,
    private readonly versions: TenantScopedCollection<ArticleVersionDoc>,
    private readonly editors: TenantScopedCollection<ArticleEditorDoc>,
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    return { articles: await this.articles.countDocuments({ productId: toBinary(target.productId) }) };
  }

  async erase(target: ProductErasureTarget): Promise<AfterProductErasure | undefined> {
    const productId = toBinary(target.productId);
    await this.editors.deleteMany({ productId });
    await this.versions.deleteMany({ productId });
    await this.articles.deleteMany({ productId });
    return undefined;
  }
}
