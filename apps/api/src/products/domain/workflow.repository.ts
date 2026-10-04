import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { Workflow } from './workflow.js';

export interface WorkflowRepository {
  /** The version with the highest number: the one new tickets run on. */
  findCurrent(productId: string): Promise<Option<Workflow>>;
  /** Any published version: a ticket keeps working on the one it was created with. */
  findVersion(productId: string, number: number): Promise<Option<Workflow>>;
  /**
   * Aggregate + outbox rows, one transaction. Versions are insert-only: a stored version is never rewritten.
   * `Err(ConcurrencyError)` when that number is already published for the product: a unique index decides, so two admins
   * publishing "version N+1" at once cannot both succeed.
   */
  save(workflow: Workflow): Promise<Result<void, ConcurrencyError>>;
}
