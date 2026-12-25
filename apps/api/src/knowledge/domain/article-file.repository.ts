import type { Option } from '../../shared/kernel/result.js';
import type { ArticleFile } from './article-file.js';

/** The files of one kind that the articles name (ADR-0170 §1), in the organization of the context. One being deleted is only seen by who deletes it. */
export interface ArticleFileRepository<F extends ArticleFile> {
  /** Joins the unit of work it is called in. */
  add(file: F): Promise<void>;
  /** A file of the product. Any letter case of the ids finds it; a value that is not an id finds nothing. */
  find(productId: string, id: string): Promise<Option<F>>;
  /**
   * Says that articles of the product name these files at `at`, and answers those an article cannot name, because the product does not have them. It joins the unit of work it is called in:
   * a save that names a file and the deletion of that file write the same row, so one of the two always sees the other.
   */
  use(productId: string, ids: readonly string[], at: Date): Promise<readonly string[]>;
  /** Up to `limit` files nobody was known to name since `before`, the oldest first. */
  unusedSince(before: Date, limit: number): Promise<readonly F[]>;
  /** Marks a file as being deleted, unless an article took it since it was read (`file.usedAt`). Answers whether it did. */
  markRemoved(file: Pick<F, 'id' | 'usedAt'>, at: Date): Promise<boolean>;
  /** Up to `limit` files marked as being deleted whose row is still there: a deletion that did not finish. */
  removed(limit: number): Promise<readonly F[]>;
  /** Forgets the file. Its bytes are deleted before. */
  delete(id: string): Promise<void>;
}
