import type { ArticleFileRepository } from './article-file.repository.js';
import type { ArticleImage } from './article-image.js';

/** The `article_images` collection. */
export type ArticleImageRepository = ArticleFileRepository<ArticleImage>;
