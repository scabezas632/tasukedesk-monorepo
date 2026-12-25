import type { ArticleFileRepository } from './article-file.repository.js';
import type { ArticleVideo } from './article-video.js';

/** The `article_videos` collection. `use` takes a video for an article only once it is ready. */
export interface ArticleVideoRepository extends ArticleFileRepository<ArticleVideo> {
  /** Says that the video is ready since `at`, unless it is being deleted. Answers whether it is there. */
  markReady(id: string, at: Date): Promise<boolean>;
  /** Of these videos, those the product has ready, in no order. */
  ready(productId: string, ids: readonly string[]): Promise<readonly ArticleVideo[]>;
}
