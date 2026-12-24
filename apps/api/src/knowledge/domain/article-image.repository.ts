import type { Option } from '../../shared/kernel/result.js';
import type { ArticleImage } from './article-image.js';

/** The `article_images` collection (ADR-0170 §1), in the organization of the context. An image being deleted is only seen by who deletes it. */
export interface ArticleImageRepository {
  /** Joins the unit of work it is called in. */
  add(image: ArticleImage): Promise<void>;
  /** An image of the product. Any letter case of the ids finds it; a value that is not an id finds nothing. */
  find(productId: string, id: string): Promise<Option<ArticleImage>>;
  /**
   * Says that articles of the product name these images at `at`, and answers those the product does not have. It joins the unit of work it is called in: a save that names an image and the
   * deletion of that image write the same row, so one of the two always sees the other.
   */
  use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]>;
  /** Up to `limit` images nobody was known to name since `before`, the oldest first. */
  unusedSince(before: Date, limit: number): Promise<readonly ArticleImage[]>;
  /** Marks an image as being deleted, unless an article took it since it was read (`image.usedAt`). Answers whether it did. */
  markRemoved(image: Pick<ArticleImage, 'id' | 'usedAt'>, at: Date): Promise<boolean>;
  /** Up to `limit` images marked as being deleted whose row is still there: a deletion that did not finish. */
  removed(limit: number): Promise<readonly ArticleImage[]>;
  /** Forgets the image. Its bytes are deleted before. */
  delete(id: string): Promise<void>;
}
