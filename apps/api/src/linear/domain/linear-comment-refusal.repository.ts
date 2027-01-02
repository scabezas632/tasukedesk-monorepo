import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { LinearCommentRefusal } from './linear-comment-refusal.js';

/** `linear_comment_refusals` (ADR-0124 §3): the comments of Linear that did not enter a ticket, and Tasuke's notice of each, in the organization of the context. */
export interface LinearCommentRefusalRepository {
  /** The refusal of this refused comment, in any letter case; `None` for none, and for a value that is no Linear id. Never matches a notice's id. */
  findByLinearComment(linearCommentId: string): Promise<Option<LinearCommentRefusal>>;
  /**
   * The refusal whose notice this comment is (Tasuke's own), in any letter case; `None` for none, and for a value that is no Linear id. Apart from
   * `findByLinearComment`, so an id that is one refusal's notice and another's refused comment answers each lookup with one refusal, never either.
   */
  findByNotice(noticeCommentId: string): Promise<Option<LinearCommentRefusal>>;
  /**
   * Writes the refusal with its events (ADR-0021), conditional on the version it was loaded with. A stale write, or a second refusal of the same comment (a
   * unique index: two runs refusing at once), is `Err(ConcurrencyError)` and writes nothing.
   */
  save(refusal: LinearCommentRefusal): Promise<Result<void, ConcurrencyError>>;
  /** ADR-0191 §7: the ids of Tasuke's notices on the ticket's issue. */
  noticesOfTicket(ticketId: string): Promise<readonly string[]>;
  /** Forgets the refusals of a ticket, once its notices were removed from Linear. No event. */
  forgetTicket(ticketId: string): Promise<void>;
}
