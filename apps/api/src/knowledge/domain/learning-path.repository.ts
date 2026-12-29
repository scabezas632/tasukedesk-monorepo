import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LearningPath, LearningPathContent, LearningPathSnapshot } from './learning-path.js';

/** A path the customers see now. */
export type PublishedLearningPath = Pick<LearningPathSnapshot, 'id' | 'productId'> & LearningPathContent;

/** The `learning_paths` collection (ADR-0177 §3), in the organization of the context. */
export interface LearningPathRepository {
  /** Any letter case of the id finds it; a value that is not an id finds nothing. */
  findById(id: string): Promise<Option<LearningPath>>;
  /** Writes the path with its events (ADR-0021), conditional on the version it was loaded with: a stale write is `Err(ConcurrencyError)` and writes nothing. */
  save(path: LearningPath): Promise<Result<void, ConcurrencyError>>;
  /** How many paths the product keeps, archived ones included. */
  countByProduct(productId: string): Promise<number>;
  /** The paths of the product, archived ones included, the last changed first. */
  listByProduct(productId: string): Promise<readonly LearningPathSnapshot[]>;
  /** The paths of these products that are published now, in no order. */
  listPublished(productIds: readonly string[]): Promise<readonly PublishedLearningPath[]>;
}
