import type { UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleImage } from '../../domain/article-image.js';
import type { ArticleImageRepository } from '../../domain/article-image.repository.js';
import type { ArticleImageDoc } from './article-image.schema.js';
import { fileOf, fileToDoc, MongoArticleFileRepository } from './mongo-article-file.repository.js';

/** `article_images` (ADR-0170 §1). */
export class MongoArticleImageRepository extends MongoArticleFileRepository<ArticleImage, ArticleImageDoc> implements ArticleImageRepository {
  protected toFile(doc: ArticleImageDoc): ArticleImage {
    return { ...fileOf(doc), width: doc.width, height: doc.height, size: doc.size };
  }

  protected toDoc(image: ArticleImage): UnscopedDoc<ArticleImageDoc> {
    return { ...fileToDoc(image), width: image.width, height: image.height, size: image.size };
  }

  /** The images of the organization in the order of their ids, after `after`: what the copy between stores walks. One being deleted has nothing to copy. */
  async after(after: string | undefined, limit: number): Promise<readonly ArticleImage[]> {
    // The driver: Mongoose casts no range over UUIDs.
    return (await this.files.driver.find({ removedAt: null, ...(after === undefined ? {} : { _id: { $gt: toBinary(after) } }) }, { sort: { _id: 1 }, limit })).map((doc) => this.toFile(doc));
  }
}
