import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearCommentRefusal } from './linear-comment-refusal.js';

/** `linear_comment_refusals` (ADR-0124 §3): the comments of Linear that did not enter a ticket, and Tasuke's notice of each, in the organization of the context. */
export interface LinearCommentRefusalRepository {
  /** The refusal of this comment, or the one whose notice it is, in any letter case; `None` for neither, and for a value that is no Linear id. */
  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentRefusal>>;
  /**
   * Writes the refusal with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second refusal of the same comment (a
   * unique index: two runs refusing at once), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(refusal: LinearCommentRefusal): Promise<Result<void, ConcurrencyError>>;
}
