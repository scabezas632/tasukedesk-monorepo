import type { UnscopedDoc } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleCaptions, CaptionsHead } from '../../domain/article-captions.js';
import type { ArticleCaptionsRepository } from '../../domain/article-captions.repository.js';
import type { ArticleCaptionsDoc } from './article-captions.schema.js';
import { fileOf, fileToDoc, MongoArticleFileRepository } from './mongo-article-file.repository.js';

/** `article_captions` (ADR-0179 §5). */
export class MongoArticleCaptionsRepository extends MongoArticleFileRepository<ArticleCaptions, ArticleCaptionsDoc> implements ArticleCaptionsRepository {
  protected toFile(doc: ArticleCaptionsDoc): ArticleCaptions {
    return { ...fileOf(doc), videoId: fromBinary(doc.videoId), cues: doc.cues.map(({ start, end, text }) => ({ start, end, text })) };
  }

  protected toDoc(captions: ArticleCaptions): UnscopedDoc<ArticleCaptionsDoc> {
    return { ...fileToDoc(captions), videoId: toBinary(captions.videoId), lines: captions.cues.length, cues: captions.cues.map((cue) => ({ ...cue })) };
  }

  async heads(productId: string, ids: readonly string[]): Promise<readonly CaptionsHead[]> {
    const theirs = this.usableOf(productId, ids);
    if (theirs === undefined) return [];
    const docs = await this.files.find(theirs, { projection: { videoId: 1, lines: 1 } });
    return docs.map((doc) => ({ id: fromBinary(doc._id), videoId: fromBinary(doc.videoId), lines: doc.lines }));
  }

  async read(productId: string, ids: readonly string[]): Promise<readonly ArticleCaptions[]> {
    const theirs = this.usableOf(productId, ids);
    return theirs === undefined ? [] : (await this.files.find(theirs)).map((doc) => this.toFile(doc));
  }
}
