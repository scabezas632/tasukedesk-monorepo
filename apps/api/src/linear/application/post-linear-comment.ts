import type { AppLogger } from '../../shared/application/app-logger.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { LinearCommentLink } from '../domain/linear-comment-link.js';
import type { LinearCommentVisibility } from '../domain/linear-comment-link.js';
import type { LinearCommentLinkRepository } from '../domain/linear-comment-link.repository.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearCommentLinkInvalidError, LinearConnectionRevokedError, LinearUnavailableError } from '../domain/linear.errors.js';
import type { LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { composeLinearComment } from './linear-comment-composer.js';
import type { LinearCommentDraft } from './linear-comment-composer.js';
import { failureOf } from './open-linear-issue.js';
import type { LinearCommentRef, LinearComments } from './ports/linear-comments.js';
import type { LinearMessageSource, LinearPanelLinks, LinearTicketMessage } from './ports/linear-ticket-source.js';

export interface PostLinearCommentDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
  readonly commentLinks: LinearCommentLinkRepository;
  readonly messages: LinearMessageSource;
  readonly panel: LinearPanelLinks;
  readonly comments: LinearComments;
  /** Whether the ticket's issue is still to be created (its task pending or running): a message waits for it instead of being dropped. */
  readonly issueInProgress: (ticketId: string) => Promise<boolean>;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  /** A UUID v4 for `CommentCreateInput.id` (Linear's format), chosen before Linear is asked. */
  readonly newCommentId: () => string;
  readonly logger: AppLogger;
}

/** The SYSTEM of the task's organization, the message by id, and the visibility its event announced (a public message or an internal note). */
export interface PostLinearCommentCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly messageId: string;
  readonly visibility: LinearCommentVisibility;
}

/**
 * Why nothing is posted, a closed set (safe to log): already posted; the message is gone or never leaves (`NOT_SYNCED`: not a new message of a person of the
 * ticket, not the kind its event said, or a reply not yet delivered); the product has no link (or the ticket none); the product does not send that kind; the
 * ticket has no issue; the link or the issue is of another workspace than the connected one.
 */
export type LinearCommentSkip = 'ALREADY_POSTED' | 'NO_MESSAGE' | 'NOT_SYNCED' | 'NOT_LINKED' | 'SWITCHED_OFF' | 'NO_ISSUE' | 'WORKSPACE_MISMATCH';

export type PostLinearCommentOutcome =
  | { readonly kind: 'POSTED'; readonly linearCommentId: string }
  | { readonly kind: 'SKIPPED'; readonly reason: LinearCommentSkip }
  /** The ticket's issue is pending (or its task still to run): try again later, the message is not dropped. */
  | { readonly kind: 'WAITING_FOR_ISSUE' };

export type PostLinearCommentError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError | LinearCommentLinkInvalidError | ConcurrencyError;

type Outcome = Result<PostLinearCommentOutcome, PostLinearCommentError>;
const skipped = (reason: LinearCommentSkip): Outcome => Ok({ kind: 'SKIPPED', reason });

/**
 * Golden rules 2 and 4: a message leaves as a comment only if it is a new message of a person of the ticket of the kind its event said: the requester's
 * public message, an agent's public reply once delivered (never while its undo window is open), or an agent's internal note. A rule's note, an imported or
 * copied message, and the message that opened the ticket (the issue's description carries it) never do.
 */
const isSynced = (message: LinearTicketMessage, visibility: LinearCommentVisibility): boolean => {
  if (message.visibility !== visibility || message.copied || message.openedTicket) return false;
  if (visibility === 'INTERNAL') return message.author === 'AGENT';
  return message.author === 'CUSTOMER' || (message.author === 'AGENT' && message.delivered);
};

/**
 * ADR-0124 §4, §5: a message of a ticket that has a Linear issue, posted once as a comment of the issue by the app in its author's name, as the product's
 * switches say when the task runs (not when the message was written): «public messages» for the conversation, «internal notes» for the notes.
 * 1. A message paired with a comment already (posted by an earlier run, or a comment of Linear imported as it, T6) is never posted again.
 * 2. The message, the product's link with its switch on, the ticket's CREATED issue (a pending one is waited for), a valid access token, and the link and the
 *    issue of the workspace connected now: without them nothing is reserved.
 * 3. The pair is reserved PENDING in `linear_comment_links` (unique per message and per comment) with a UUID v4 chosen now, and Linear is asked to post the
 *    comment with that id (`CommentCreateInput.id`). A retry after a lost answer reads that id back first, so it finds the comment it posted; a create Linear
 *    refuses is read back too before it is believed.
 * 4. The pair becomes POSTED with `linear.comment-posted`. Any failure of Linear leaves it PENDING for the next try. The log names ids and closed sets only.
 */
export class PostLinearComment {
  constructor(private readonly deps: PostLinearCommentDeps) {}

  async execute(command: PostLinearCommentCommand): Promise<Outcome> {
    const { deps } = this;
    const ticketId = canonicalUuid(command.ticketId);
    const messageId = canonicalUuid(command.messageId);
    if (ticketId === undefined || messageId === undefined) return skipped('NO_MESSAGE');
    const existing = await deps.commentLinks.findByMessage(messageId);
    if (existing.isSome() && existing.unwrap().posted) return skipped('ALREADY_POSTED');

    const found = await deps.messages.messageOf(ticketId, messageId);
    if (found.isNone()) return skipped('NO_MESSAGE');
    const message = found.unwrap();
    if (!isSynced(message, command.visibility)) return skipped('NOT_SYNCED');
    const { productId } = message;
    if (productId === null) return skipped('NOT_LINKED');
    const linked = await deps.links.findByProduct(productId);
    if (linked.isNone()) return skipped('NOT_LINKED');
    const settings = linked.unwrap().settings;
    if (!(command.visibility === 'PUBLIC' ? settings.content.publicMessages : settings.content.internalNotes)) return skipped('SWITCHED_OFF');

    const ticketIssue = await deps.ticketIssues.findByTicket(ticketId);
    if (ticketIssue.isNone()) return (await deps.issueInProgress(ticketId)) ? Ok({ kind: 'WAITING_FOR_ISSUE' }) : skipped('NO_ISSUE');
    const issue = ticketIssue.unwrap();
    const created = issue.created;
    if (created === undefined) return Ok({ kind: 'WAITING_FOR_ISSUE' });
    if (issue.productId !== productId) return skipped('NOT_LINKED'); // the issue belongs to the product's team it was created for (ADR-0124 §8)
    const access = await deps.accessTokens.accessToken(command.actor.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const { accessToken, workspaceId } = access.unwrap();
    if (settings.workspaceId !== workspaceId || issue.target.workspaceId !== workspaceId) return skipped('WORKSPACE_MISMATCH');

    const ctx = deps.contexts.create({ actor: command.actor });
    const reserved = existing.isSome() ? Ok(existing.unwrap()) : await this.reserve({ ticketId, productId, messageId, visibility: command.visibility, linearIssueId: created.id }, ctx);
    if (reserved.isErr()) return Err(reserved.unwrapErr());
    const pending = reserved.unwrap();
    if (pending.posted) return skipped('ALREADY_POSTED');

    const now = deps.clock.now();
    const draft = composeLinearComment({ message, ticketUrl: await deps.panel.ticketUrl(command.actor.tenantId, ticketId, productId) });
    const comment = await this.commentOf(accessToken, pending, draft, now);
    if (comment.isErr()) return this.failed(comment.unwrapErr(), ticketId, messageId);
    const marked = pending.markPosted(comment.unwrap(), ctx);
    if (marked.isErr()) return this.failed(marked.unwrapErr(), ticketId, messageId);
    const saved = await deps.commentLinks.save(pending);
    if (saved.isErr()) {
      // A concurrent run marked it first: the same comment (the same reserved id).
      const again = await deps.commentLinks.findByMessage(messageId);
      return again.isSome() && again.unwrap().posted ? skipped('ALREADY_POSTED') : Err(saved.unwrapErr());
    }
    deps.logger.info('linear_comment_posted', { ticketId, messageId, linearCommentId: pending.linearCommentId });
    return Ok({ kind: 'POSTED', linearCommentId: pending.linearCommentId });
  }

  /** The pair reserved now, or the one another run reserved first (the unique indexes let one in): either way the stored one is the one to go on with. */
  private async reserve(input: Omit<Parameters<typeof LinearCommentLink.reserve>[0], 'linearCommentId'>, ctx: DomainContext): Promise<Result<LinearCommentLink, LinearCommentLinkInvalidError | ConcurrencyError>> {
    const link = LinearCommentLink.reserve({ ...input, linearCommentId: this.deps.newCommentId() }, ctx);
    if (link.isErr()) return Err(link.unwrapErr());
    const saved = await this.deps.commentLinks.save(link.unwrap());
    if (saved.isErr() && !(saved.unwrapErr() instanceof ConcurrencyError)) return Err(saved.unwrapErr());
    const stored = await this.deps.commentLinks.findByMessage(input.messageId);
    return stored.isSome() ? Ok(stored.unwrap()) : Err(new ConcurrencyError('LinearCommentLink', input.messageId));
  }

  /** The reserved comment: found by its id if an earlier try posted it, else posted with that id; a refused create is read back before it is believed. */
  private async commentOf(accessToken: string, pending: LinearCommentLink, draft: LinearCommentDraft, now: Date): Promise<Result<LinearCommentRef, ReturnType<typeof failureOf>>> {
    const { comments } = this.deps;
    const id = pending.linearCommentId;
    const before = await comments.findComment(accessToken, id, now);
    if (before.kind !== 'OK') return Err(failureOf(before));
    if (before.value !== null) return Ok(before.value);
    const created = await comments.createComment(accessToken, { id, issueId: pending.linearIssueId, body: draft.body, createAsUser: draft.createAsUser }, now);
    if (created.kind === 'OK') return Ok(created.value);
    if (created.kind !== 'UNEXPECTED') return Err(failureOf(created));
    const after = await comments.findComment(accessToken, id, now);
    if (after.kind !== 'OK') return Err(failureOf(after));
    return after.value === null ? Err(new LinearUnexpectedResponseError()) : Ok(after.value);
  }

  private failed<E extends PostLinearCommentError>(error: E, ticketId: string, messageId: string): Result<never, E> {
    this.deps.logger.warn('linear_comment_not_posted', { ticketId, messageId, code: error.code });
    return Err(error);
  }
}
