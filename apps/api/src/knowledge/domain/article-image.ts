import type { ArticleFile } from './article-file.js';

/** ADR-0170 §1: what an image may weigh when it is uploaded. What is kept is smaller: it is written again as WebP. */
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;

export interface ArticleImage extends ArticleFile {
  readonly width: number;
  readonly height: number;
  /** The bytes kept. */
  readonly size: number;
}
