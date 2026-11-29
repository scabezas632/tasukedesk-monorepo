import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isLinearId } from './linear-ids.js';
import { LinearCommentLinkInvalidError, LinearUnexpectedResponseError } from './linear.errors.js';

/** ADR-0124 §3: a comment of Linear did not enter the ticket, and Tasuke answers it once on the issue. */
export const LINEAR_COMMENT_REFUSED = 'linear.comment-refused';
export const LINEAR_COMMENT_REFUSAL_AGGREGATE = 'LinearCommentRefusal';

/**
 * Why a comment did not enter (golden rule 3): `AUTHOR_UNMAPPED`, its author is no active agent of the organization by that e-mail; `NOT_ALLOWED`, the agent
 * may not add a note to the ticket (the ticketing context said so).
 */
export type LinearCommentRefusalReason = 'AUTHOR_UNMAPPED' | 'NOT_ALLOWED';
export const LINEAR_COMMENT_REFUSAL_REASONS: readonly LinearCommentRefusalReason[] = ['AUTHOR_UNMAPPED', 'NOT_ALLOWED'];
/** `PENDING`: refused, the notice's id chosen, Linear not yet known to have it. `POSTED`: Linear has the notice. */
export type LinearCommentRefusalStatus = 'PENDING' | 'POSTED';
export const LINEAR_COMMENT_REFUSAL_STATUSES: readonly LinearCommentRefusalStatus[] = ['PENDING', 'POSTED'];

export interface LinearCommentRefusalInput {
  readonly ticketId: string;
  readonly productId: string;
  readonly linearIssueId: string;
  /** The refused comment, by the id Linear gave it (any Linear id). */
  readonly linearCommentId: string;
  /** The UUID v4 Tasuke asks Linear to give its notice (`CommentCreateInput.id`), so a retry finds the notice instead of posting a second. */
  readonly noticeCommentId: string;
  readonly reason: LinearCommentRefusalReason;
}

export interface LinearCommentRefusalSnapshot {
  readonly id: string;
  readonly version: number;
  readonly ticketId: string;
  readonly productId: string;
  readonly linearIssueId: string;
  readonly linearCommentId: string;
  readonly noticeCommentId: string;
  readonly reason: LinearCommentRefusalReason;
  readonly status: LinearCommentRefusalStatus;
  readonly refusedAt: Date;
  readonly postedAt: Date | null;
}

/** `CommentCreateInput.id`: «The identifier in UUID v4 format» (Linear's schema). */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const noticeIdOf = (value: string): string | undefined => {
  const lower = value.toLowerCase();
  return UUID_V4.test(lower) ? lower : undefined;
};
/** Whether stored ids are as a refusal keeps them (a stored one that is not is corrupt): the refused comment's a lowercase Linear id, the notice's a lowercase UUID v4. */
export const isStoredRefusalIds = (linearCommentId: string, noticeCommentId: string): boolean =>
  isLinearId(linearCommentId) && linearCommentId === linearCommentId.toLowerCase() && UUID_V4.test(noticeCommentId);

/**
 * A comment of Linear that did not enter the ticket (ADR-0124 §3, golden rule 3), in its own collection (`linear_comment_refusals`), unique per refused comment
 * and per notice: a comment is refused once (a replayed or retried webhook finds it), and the notice Tasuke posts on the issue is known as Tasuke's when its
 * webhook comes back, so it is never imported nor refused in turn. Only ids and a closed reason are kept: nothing of the comment's text or its author.
 */
export class LinearCommentRefusal extends AggregateRoot<string> {
  private constructor(private state: LinearCommentRefusalSnapshot) {
    super(state.id, state.version);
  }

  static refuse(input: LinearCommentRefusalInput, ctx: DomainContext): Result<LinearCommentRefusal, LinearCommentLinkInvalidError> {
    const ticketId = canonicalUuid(input.ticketId);
    if (ticketId === undefined) return Err(new LinearCommentLinkInvalidError('ticketId'));
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return Err(new LinearCommentLinkInvalidError('productId'));
    if (!isLinearId(input.linearIssueId)) return Err(new LinearCommentLinkInvalidError('linearIssueId'));
    if (!isLinearId(input.linearCommentId)) return Err(new LinearCommentLinkInvalidError('linearCommentId'));
    const noticeCommentId = noticeIdOf(input.noticeCommentId);
    if (noticeCommentId === undefined) return Err(new LinearCommentLinkInvalidError('noticeCommentId'));
    if (!LINEAR_COMMENT_REFUSAL_REASONS.includes(input.reason)) return Err(new LinearCommentLinkInvalidError('reason'));
    const linearCommentId = input.linearCommentId.toLowerCase();
    const refusal = new LinearCommentRefusal({
      id: ctx.nextId(),
      version: 0,
      ticketId,
      productId,
      linearIssueId: input.linearIssueId,
      linearCommentId,
      noticeCommentId,
      reason: input.reason,
      status: 'PENDING',
      refusedAt: ctx.now,
      postedAt: null,
    });
    const payload = { refusalId: refusal.id, ticketId, productId, linearIssueId: input.linearIssueId, linearCommentId, noticeCommentId, reason: input.reason };
    refusal.record(eventOf(LINEAR_COMMENT_REFUSED, { type: LINEAR_COMMENT_REFUSAL_AGGREGATE, id: refusal.id, productId }, payload, ctx));
    return Ok(refusal);
  }

  static fromSnapshot(snapshot: LinearCommentRefusalSnapshot): LinearCommentRefusal {
    return new LinearCommentRefusal({ ...snapshot });
  }

  get linearIssueId(): string {
    return this.state.linearIssueId;
  }

  get noticeCommentId(): string {
    return this.state.noticeCommentId;
  }

  get reason(): LinearCommentRefusalReason {
    return this.state.reason;
  }

  get noticePosted(): boolean {
    return this.state.status === 'POSTED';
  }

  /** Whether a comment of Linear is this refusal's own notice (in any letter case). */
  isNotice(linearCommentId: string): boolean {
    return linearCommentId.toLowerCase() === this.state.noticeCommentId;
  }

  /** Linear has the notice: posted, nothing recorded. An answer naming another comment is refused and the notice stays pending. */
  markNoticePosted(comment: { readonly id: string }, ctx: DomainContext): Result<void, LinearUnexpectedResponseError> {
    if (noticeIdOf(comment.id) !== this.state.noticeCommentId) return Err(new LinearUnexpectedResponseError());
    if (this.state.status === 'POSTED') return Ok(undefined);
    this.state = { ...this.state, status: 'POSTED', postedAt: ctx.now };
    return Ok(undefined);
  }

  toSnapshot(): LinearCommentRefusalSnapshot {
    return { ...this.state, version: this.version };
  }
}
