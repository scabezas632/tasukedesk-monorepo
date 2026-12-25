import { articleFileSchema } from './article-file.schema.js';
import type { ArticleFileDoc } from './article-file.schema.js';

export const ARTICLE_IMAGES_COLLECTION = 'article_images';

/** One image of a product (ADR-0170 §1); its bytes are in the `ArticleImageStore`. */
export interface ArticleImageDoc extends ArticleFileDoc {
  width: number;
  height: number;
  size: number;
}

const number = { type: Number, required: true } as const;

export const ArticleImageSchema = articleFileSchema<ArticleImageDoc>(ARTICLE_IMAGES_COLLECTION, { width: number, height: number, size: number });
