import type { AfterProductErasure, ProductDataCounts, ProductDataEraser, ProductErasureTarget } from '../../products/application/ports/product-data-eraser.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { TenantScopedCollection } from '../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../shared/infrastructure/persistence/uuid-binary.js';
import type { Option } from '../../shared/kernel/result.js';
import type { ArticleImageStore } from '../application/ports/article-images.js';
import type { ArticleVideoStore } from '../application/ports/article-videos.js';
import type { ArticleFileBytes } from '../application/sweep-unused-article-files.js';
import type { ArticleFileKind } from '../domain/article-file.js';
import type { AcademyPortalDoc } from './persistence/academy-portal.schema.js';
import type { ArticleFileDoc } from './persistence/article-file.schema.js';
import type { ArticleImageDoc } from './persistence/article-image.schema.js';
import type { ArticleReadingDoc } from './persistence/article-reading.schema.js';
import type { ArticleShowingDoc } from './persistence/article-showing.schema.js';
import type { ArticleCaptionsDoc } from './persistence/article-captions.schema.js';
import type { ArticleVideoDoc } from './persistence/article-video.schema.js';
import type { ArticleDoc, ArticleEditorDoc, ArticleVersionDoc } from './persistence/article.schema.js';
import type { CertificateDoc } from './persistence/certificate.schema.js';
import type { ExamAttemptDoc } from './persistence/exam-attempt.schema.js';
import type { ExamDoc } from './persistence/exam.schema.js';
import type { KnowledgeSettingsDoc } from './persistence/knowledge-settings.schema.js';
import type { CourseDoc } from './persistence/course.schema.js';
import type { LearningPathDoc } from './persistence/learning-path.schema.js';
import type { LearningProgressDoc } from './persistence/learning-progress.schema.js';

/**
 * Implements the products port `ProductDataEraser` (ADR-0115 §3) for the academy: the articles, the courses and the paths of a product, archived ones included, with every version that was published and
 * their exams, what its customers were shown, read, answered and completed, the certificates they were issued, its settings, its portal and the rows of its images and videos, with their subtitles; the files themselves go once
 * the deletion committed.
 */
export class KnowledgeProductEraser implements ProductDataEraser {
  readonly name = 'knowledge';

  constructor(
    private readonly deps: {
      readonly articles: TenantScopedCollection<ArticleDoc>;
      readonly versions: TenantScopedCollection<ArticleVersionDoc>;
      readonly editors: TenantScopedCollection<ArticleEditorDoc>;
      readonly images: TenantScopedCollection<ArticleImageDoc>;
      readonly videos: TenantScopedCollection<ArticleVideoDoc>;
      readonly captions: TenantScopedCollection<ArticleCaptionsDoc>;
      /** One document per product, under its id. */
      readonly settings: TenantScopedCollection<KnowledgeSettingsDoc>;
      /** The same (ADR-0176 §1). */
      readonly portals: TenantScopedCollection<AcademyPortalDoc>;
      readonly readings: TenantScopedCollection<ArticleReadingDoc>;
      readonly showings: TenantScopedCollection<ArticleShowingDoc>;
      readonly courses: TenantScopedCollection<CourseDoc>;
      readonly learningPaths: TenantScopedCollection<LearningPathDoc>;
      readonly progress: TenantScopedCollection<LearningProgressDoc>;
      readonly exams: TenantScopedCollection<ExamDoc>;
      readonly attempts: TenantScopedCollection<ExamAttemptDoc>;
      readonly certificates: TenantScopedCollection<CertificateDoc>;
      readonly imageStore: Pick<ArticleImageStore, 'delete'>;
      /** `None` in an installation that keeps no videos now, though it may have. */
      readonly videoStore: Option<Pick<ArticleVideoStore, 'delete'>>;
      readonly logger: AppLogger;
    },
  ) {}

  async count(target: ProductErasureTarget): Promise<ProductDataCounts> {
    const productId = toBinary(target.productId);
    const [articles, courses, learningPaths, certificates] = await Promise.all([
      this.deps.articles.countDocuments({ productId }),
      this.deps.courses.countDocuments({ productId }),
      this.deps.learningPaths.countDocuments({ productId }),
      this.deps.certificates.countDocuments({ productId }),
    ]);
    return { articles, courses, learningPaths, certificates };
  }

  async erase(target: ProductErasureTarget): Promise<AfterProductErasure | undefined> {
    const { articles, versions, editors, images, videos, captions, settings, portals, readings, showings, courses, learningPaths, progress, exams, attempts, certificates, imageStore, videoStore } = this.deps;
    const productId = toBinary(target.productId);
    const imageIds = await this.takeFiles(images, productId);
    const videoIds = await this.takeFiles(videos, productId);
    await captions.deleteMany({ productId });
    await editors.deleteMany({ productId });
    await readings.deleteMany({ productId });
    await showings.deleteMany({ productId });
    await progress.deleteMany({ productId });
    await attempts.deleteMany({ productId });
    await certificates.deleteMany({ productId });
    await exams.deleteMany({ productId });
    await learningPaths.deleteMany({ productId });
    await courses.deleteMany({ productId });
    await versions.deleteMany({ productId });
    await articles.deleteMany({ productId });
    await settings.deleteMany({ _id: productId });
    await portals.deleteMany({ _id: productId });
    if (imageIds.length + videoIds.length === 0) return undefined;
    return async () => {
      await this.eraseBytes('image', imageStore, target, imageIds);
      await this.eraseBytes('video', videoStore.isSome() ? videoStore.unwrap() : undefined, target, videoIds);
    };
  }

  /** The ids of the files of the product, whose rows are gone. */
  private async takeFiles<D extends ArticleFileDoc>(rows: TenantScopedCollection<D>, productId: Binary): Promise<readonly string[]> {
    const ids = (await rows.find({ productId }, { projection: { _id: 1 } })).map((doc) => fromBinary(doc._id));
    if (ids.length > 0) await rows.deleteMany({ productId });
    return ids;
  }

  private async eraseBytes(kind: ArticleFileKind, store: ArticleFileBytes | undefined, { tenantId, productId }: ProductErasureTarget, ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const erased = store === undefined ? false : await store.delete(tenantId, id).then(() => true, () => false);
      if (!erased) this.deps.logger.warn(`article_${kind}_delete_failed`, { productId, [`${kind}Id`]: id });
    }
  }
}
