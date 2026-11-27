import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { isLinearId } from './linear-ids.js';
import { LinearCommentLinkInvalidError, LinearUnexpectedResponseError } from './linear.errors.js';

/** ADR-0124 §4, §5: a message of the ticket is a comment of its issue, posted once. */
export const LINEAR_COMMENT_POSTED = 'linear.comment-posted';
export const LINEAR_COMMENT_LINK_AGGREGATE = 'LinearCommentLink';

/** `PENDING`: reserved, the comment id chosen, Linear not yet known to have it. `POSTED`: Linear has it. */
export type LinearCommentLinkStatus = 'PENDING' | 'POSTED';
export const LINEAR_COMMENT_LINK_STATUSES: readonly LinearCommentLinkStatus[] = ['PENDING', 'POSTED'];
/** Where the pair began: `TASUKE`, a message posted as a comment (ADR-0124 §4). T6 adds the comments of Linear imported as messages (§3), so neither echoes. */
export type LinearCommentOrigin = 'TASUKE';
export const LINEAR_COMMENT_ORIGINS: readonly LinearCommentOrigin[] = ['TASUKE'];
/** The visibility of the message: a public message of the conversation or an internal note (golden rule 2). */
export type LinearCommentVisibility = 'PUBLIC' | 'INTERNAL';
export const LINEAR_COMMENT_VISIBILITIES: readonly LinearCommentVisibility[] = ['PUBLIC', 'INTERNAL'];

export interface LinearCommentLinkSnapshot {
  readonly id: string;
  readonly version: number;
  readonly ticketId: string;
  readonly productId: string;
  readonly messageId: string;
  readonly visibility: LinearCommentVisibility;
  readonly origin: LinearCommentOrigin;
  /** The ticket's issue, the comment's parent. */
  readonly linearIssueId: string;
  /** The UUID v4 Linear is asked to give the comment (`CommentCreateInput.id`): one per message, and one message per comment. */
  readonly linearCommentId: string;
  readonly status: LinearCommentLinkStatus;
  readonly reservedAt: Date;
  readonly postedAt: Date | null;
}

export interface LinearCommentLinkReservation {
  readonly ticketId: string;
  readonly productId: string;
  readonly messageId: string;
  readonly visibility: LinearCommentVisibility;
  readonly linearIssueId: string;
  readonly linearCommentId: string;
}

/** What a pending pair is reserved for: the ticket's issue of now and the visibility of the message's event. */
export interface LinearCommentLinkTarget {
  readonly linearIssueId: string;
  readonly visibility: LinearCommentVisibility;
}

/** `CommentCreateInput.id`: «The identifier in UUID v4 format» (Linear's schema). */
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const commentIdOf = (value: string): string | undefined => {
  const lower = value.toLowerCase();
  return UUID_V4.test(lower) ? lower : undefined;
};
/** Whether a value is a comment id as a link keeps it: a UUID v4 in lowercase (a stored one that is not is corrupt). */
export const isStoredLinearCommentId = (value: string): boolean => UUID_V4.test(value);

/**
 * The pair of a message and its Linear comment (ADR-0124 §4, §5), in its own collection: no message document changes shape. It is unique per message and per
 * Linear comment, so a message is never posted twice and a comment never names two messages: a comment Tasuke posted that comes back (T6) is known as
 * Tasuke's. It is reserved before Linear is asked, with the id Linear is asked to use, so asking again after a lost answer finds that comment. Only ids are
 * kept: nothing of the message's text.
 */
export class LinearCommentLink extends AggregateRoot<string> {
  private constructor(private state: LinearCommentLinkSnapshot) {
    super(state.id, state.version);
  }

  /** Every id in canonical form: Tasuke's as UUIDs, the comment id as the UUID v4 Linear takes, the issue as a Linear id. */
  static reserve(input: LinearCommentLinkReservation, ctx: DomainContext): Result<LinearCommentLink, LinearCommentLinkInvalidError> {
    const ticketId = canonicalUuid(input.ticketId);
    if (ticketId === undefined) return Err(new LinearCommentLinkInvalidError('ticketId'));
    const productId = canonicalUuid(input.productId);
    if (productId === undefined) return Err(new LinearCommentLinkInvalidError('productId'));
    const messageId = canonicalUuid(input.messageId);
    if (messageId === undefined) return Err(new LinearCommentLinkInvalidError('messageId'));
    if (!LINEAR_COMMENT_VISIBILITIES.includes(input.visibility)) return Err(new LinearCommentLinkInvalidError('visibility'));
    if (!isLinearId(input.linearIssueId)) return Err(new LinearCommentLinkInvalidError('linearIssueId'));
    const linearCommentId = commentIdOf(input.linearCommentId);
    if (linearCommentId === undefined) return Err(new LinearCommentLinkInvalidError('linearCommentId'));
    return Ok(
      new LinearCommentLink({
        id: ctx.nextId(),
        version: 0,
        ticketId,
        productId,
        messageId,
        visibility: input.visibility,
        origin: 'TASUKE',
        linearIssueId: input.linearIssueId,
        linearCommentId,
        status: 'PENDING',
        reservedAt: ctx.now,
        postedAt: null,
      }),
    );
  }

  static fromSnapshot(snapshot: LinearCommentLinkSnapshot): LinearCommentLink {
    return new LinearCommentLink({ ...snapshot });
  }

  get messageId(): string {
    return this.state.messageId;
  }

  get linearIssueId(): string {
    return this.state.linearIssueId;
  }

  get visibility(): LinearCommentVisibility {
    return this.state.visibility;
  }

  /** Whether the pair is for this issue and this visibility. */
  matches(target: LinearCommentLinkTarget): boolean {
    return this.state.linearIssueId === target.linearIssueId && this.state.visibility === target.visibility;
  }

  /**
   * A pending pair reserved for another issue than the ticket's of now, or another visibility than its event's, is reserved again for those with a new comment
   * id: the old id may name a comment of the old issue, and a comment never names two messages. A posted pair is never reserved again (`status`). Nothing is
   * recorded: a reservation has no event.
   */
  reserveAgain(input: LinearCommentLinkTarget & { readonly linearCommentId: string }, ctx: DomainContext): Result<void, LinearCommentLinkInvalidError> {
    if (this.state.status !== 'PENDING') return Err(new LinearCommentLinkInvalidError('status'));
    if (!LINEAR_COMMENT_VISIBILITIES.includes(input.visibility)) return Err(new LinearCommentLinkInvalidError('visibility'));
    if (!isLinearId(input.linearIssueId)) return Err(new LinearCommentLinkInvalidError('linearIssueId'));
    const linearCommentId = commentIdOf(input.linearCommentId);
    if (linearCommentId === undefined) return Err(new LinearCommentLinkInvalidError('linearCommentId'));
    this.state = { ...this.state, linearIssueId: input.linearIssueId, visibility: input.visibility, linearCommentId, reservedAt: ctx.now };
    return Ok(undefined);
  }

  get linearCommentId(): string {
    return this.state.linearCommentId;
  }

  get posted(): boolean {
    return this.state.status === 'POSTED';
  }

  /**
   * Linear has the comment: `linear.comment-posted` is recorded once. An answer naming another comment than the one reserved, or no id, is refused (the pair
   * would point at a comment Tasuke did not ask for), and the link stays pending; once posted too, so an `Ok` always means the reserved comment.
   */
  markPosted(comment: { readonly id: string }, ctx: DomainContext): Result<void, LinearUnexpectedResponseError> {
    if (commentIdOf(comment.id) !== this.state.linearCommentId) return Err(new LinearUnexpectedResponseError());
    if (this.state.status === 'POSTED') return Ok(undefined);
    this.state = { ...this.state, status: 'POSTED', postedAt: ctx.now };
    const { ticketId, productId, messageId, visibility, linearIssueId, linearCommentId } = this.state;
    this.record(eventOf(LINEAR_COMMENT_POSTED, { type: LINEAR_COMMENT_LINK_AGGREGATE, id: this.id, productId }, { commentLinkId: this.id, ticketId, productId, messageId, visibility, linearIssueId, linearCommentId }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): LinearCommentLinkSnapshot {
    return { ...this.state, version: this.version };
  }
}
