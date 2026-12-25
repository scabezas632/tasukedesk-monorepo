import type { AfterProductErasure, ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../products/application/ports/product-data-eraser.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleImageStore } from '../application/ports/article-images.js';
import type { ArticleImageDoc } from './persistence/article-image.schema.js';
import type { ArticleReadingDoc } from './persistence/article-reading.schema.js';
import type { ArticleShowingDoc } from './persistence/article-showing.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './persistence/article.schema.js';
import type { KnowledgeSettingsDoc } from './persistence/knowledge-settings.schema.js';
import type { LearningPathDoc } from './persistence/learning-path.schema.js';
import type { LearningProgressDoc } from './persistence/learning-progress.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the academy: the articles and the paths of a product, archived ones included, with every version that was published,
 * what its customers were shown, read and completed, its settings and the rows of its images; the bytes of the images go once the deletion committed.
 */
export class KnowledgeProductEraser implements ProductDataEraser {
  readonly name = 'knowledge';

  constructor(
    private readonly deps: {
      readonly articles: TenantScopedCollection<ArticleDoc>;
      readonly versions: TenantScopedCollection<ArticleVersionDoc>;
      readonly editors: TenantScopedCollection<ArticleEditorDoc>;
      readonly images: TenantScopedCollection<ArticleImageDoc>;
      /** One document per product, under its id. */
      readonly settings: TenantScopedCollection<KnowledgeSettingsDoc>;
      readonly readings: TenantScopedCollection<ArticleReadingDoc>;
      readonly showings: TenantScopedCollection<ArticleShowingDoc>;
      readonly paths: TenantScopedCollection<LearningPathDoc>;
      readonly progress: TenantScopedCollection<LearningProgressDoc>;
      readonly store: Pick<ArticleImageStore, 'delete'>;
      readonly logger: AppLogger;
    },
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    const productId = toBinary(target.productId);
    const [articles, learningPaths] = await Promise.all([this.deps.articles.countDocuments({ productId }), this.deps.paths.countDocuments({ productId })]);
    return { articles, learningPaths };
  }

  async erase(target: ProductErasureTarget): Promise<AfterProductErasure | undefined> {
    const { articles, versions, editors, images, settings, readings, showings, paths, progress, store, logger } = this.deps;
    const productId = toBinary(target.productId);
    const imageIds = (await images.find({ productId }, { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id));
    await editors.deleteMany({ productId });
    await readings.deleteMany({ productId });
    await showings.deleteMany({ productId });
    await progress.deleteMany({ productId });
    await paths.deleteMany({ productId });
    await versions.deleteMany({ productId });
    await articles.deleteMany({ productId });
    await settings.deleteMany({ _id: productId });
    if (imageIds.length === 0) return undefined;
    await images.deleteMany({ productId });
    return async () => {
      for (const imageId of imageIds) {
        await store.delete(target.tenantId, imageId).catch(() => logger.warn('article_image_delete_failed', { productId: target.productId, imageId }));
      }
    };
  }
}
