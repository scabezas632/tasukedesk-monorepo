/** ADR-0170 §1: what an image may weigh when it is uploaded. What is kept is smaller: it is written again as WebP. */
export const MAX_ARTICLE_IMAGE_BYTES = 5 * 1024 * 1024;

/** An image of ONE product, which its articles name by id. Its bytes, which never change, are in the `ArticleImageStore` under the same id. */
export interface ArticleImage {
  readonly id: string;
  readonly productId: string;
  readonly width: number;
  readonly height: number;
  /** The bytes kept. */
  readonly size: number;
  readonly createdAt: Date;
  readonly createdBy: string | null;
  /** The last time an article was known to name it, or its upload: an image nobody names is kept for a while from here. */
  readonly usedAt: Date;
  /** Set once it is being deleted: no article takes it from then on. */
  readonly removedAt: Date | null;
}
