import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearCommentLink } from './linear-comment-link.js';

export interface PostedLinearComment {
  readonly ticketId: string;
  readonly linearIssueId: string;
  readonly linearCommentId: string;
}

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
  /** ADR-0191 §7: the ids of the comments Tasuke posted on the ticket's issue. */
  postedOfTicket(ticketId: string): Promise<readonly string[]>;
  /** The comments Tasuke posted of these messages, never one written in Linear. */
  ofMessages(messageIds: readonly string[]): Promise<readonly PostedLinearComment[]>;
  /** Forgets the pairs of a ticket, or of some comments, once what they named was removed from Linear. No event. */
  forgetTicket(ticketId: string): Promise<void>;
  forgetComments(linearCommentIds: readonly string[]): Promise<void>;
}
