import type { UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleVideo } from '../../domain/article-video.js';
import type { ArticleVideoRepository } from '../../domain/article-video.repository.js';
import type { ArticleVideoDoc } from './article-video.schema.js';
import { fileOf, fileToDoc, MongoArticleFileRepository } from './mongo-article-file.repository.js';

/** `article_videos` (ADR-0170 §1). */
export class MongoArticleVideoRepository extends MongoArticleFileRepository<ArticleVideo, ArticleVideoDoc> implements ArticleVideoRepository {
  protected override readonly usable = { readyAt: { $type: 'date' } };

  protected toFile(doc: ArticleVideoDoc): ArticleVideo {
    const versions = doc.versions.map(({ quality, width, height, size }) => ({ quality, width, height, size }));
    return { ...fileOf(doc), pictureOf: doc.pictureOf === undefined || doc.pictureOf === null ? null : fromBinary(doc.pictureOf), duration: doc.duration, versions, readyAt: doc.readyAt };
  }

  protected toDoc(video: ArticleVideo): UnscopedDoc<ArticleVideoDoc> {
    return { ...fileToDoc(video), pictureOf: video.pictureOf === null ? null : toBinary(video.pictureOf), duration: video.duration, versions: video.versions.map((version) => ({ ...version })), readyAt: video.readyAt };
  }

  async markReady(id: string, at: Date): Promise<boolean> {
    const video = { _id: toBinary(id), removedAt: null };
    if ((await this.files.updateOne({ ...video, readyAt: null }, { $set: { readyAt: at } })).matchedCount === 1) return true;
    return (await this.files.countDocuments(video)) === 1; // it was ready already, since another day
  }

  async ready(productId: string, ids: readonly string[]): Promise<readonly ArticleVideo[]> {
    const theirs = this.usableOf(productId, ids);
    return theirs === undefined ? [] : (await this.files.find(theirs)).map((doc) => this.toFile(doc));
  }
}
