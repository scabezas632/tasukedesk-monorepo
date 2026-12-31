import type { ArticleCaptions, CaptionsHead } from './article-captions.js';
import type { ArticleFileRepository } from './article-file.repository.js';

/** The `article_captions` collection. */
export interface ArticleCaptionsRepository extends ArticleFileRepository<ArticleCaptions> {
  /** Of these subtitles, those the product has, without what they say, in no order. */
  heads(productId: string, ids: readonly string[]): Promise<readonly CaptionsHead[]>;
  /** The same ones with what they say. */
  read(productId: string, ids: readonly string[]): Promise<readonly ArticleCaptions[]>;
}
