import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearCommentLink } from './linear-comment-link.js';

/** `linear_comment_links` (ADR-0124 §4, §5): which message each Linear comment is, both ways, in the organization of the context. */
export interface LinearCommentLinkRepository {
  /** `None` for a message without a comment, and for a value that is no id. */
  findByMessage(messageId: string): Promise<Option<LinearCommentLink>>;
  /** `None` for a comment Tasuke has no message of, and for a value that is no Linear id. */
  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentLink>>;
  /**
   * Writes the link with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second link of the same message or of the
   * same comment (unique indexes: two runs reserving at once), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(link: LinearCommentLink): Promise<Result<void, ConcurrencyError>>;
}
