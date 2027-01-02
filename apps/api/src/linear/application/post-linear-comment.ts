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
import type { LinearMessageSource, LinearPanelLinks, LinearSyncedMessage, LinearTicketMessage } from './ports/linear-ticket-source.js';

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
 * ticket, not the kind its event said, or a reply not yet delivered); the product has no link (or the ticket none, or its issue is of another product); the
 * product does not send that kind; the link or the issue is of another workspace than the connected one; the ticket opened before its product was linked
 * and nobody asked for its issue (`NO_ISSUE`: none will ever come); the issue was removed with a person's data (ADR-0191 §7). Any other ticket without a created issue is no skip: it is `WAITING_FOR_ISSUE`, and the
 * task bounds that wait.
 */
export type LinearCommentSkip = 'ALREADY_POSTED' | 'NO_MESSAGE' | 'NOT_SYNCED' | 'NOT_LINKED' | 'SWITCHED_OFF' | 'WORKSPACE_MISMATCH' | 'NO_ISSUE' | 'ISSUE_DETACHED' | 'ISSUE_REMOVED';

export type PostLinearCommentOutcome =
  | { readonly kind: 'POSTED'; readonly linearCommentId: string }
  | { readonly kind: 'SKIPPED'; readonly reason: LinearCommentSkip }
  /**
   * The ticket has no created issue yet: try again later, the message is not dropped. `ON_ITS_WAY`: the issue is pending or the task that creates it is still
   * to run. `NOT_SEEN`: neither yet, which the ticket-opened consumer may still change (it runs apart from this one). `since`: when the issue was due from
   * (asked for, or the ticket opened), from which the task bounds each wait, whatever pauses the task made for other reasons (a rate limit).
   */
  | { readonly kind: 'WAITING_FOR_ISSUE'; readonly issue: 'ON_ITS_WAY' | 'NOT_SEEN'; readonly since: Date };

export type PostLinearCommentError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError | LinearCommentLinkInvalidError | ConcurrencyError;

type Outcome = Result<PostLinearCommentOutcome, PostLinearCommentError>;
const skipped = (reason: LinearCommentSkip): Outcome => Ok({ kind: 'SKIPPED', reason });

/**
 * Golden rules 2 and 4: a message leaves as a comment only if it is a new message of a person of the ticket of the kind its event said: the requester's
 * public message, an agent's public reply once delivered (never while its undo window is open), or an agent's internal note. A rule's note, an imported or
 * copied message, and the message that opened the ticket (the issue's description carries it) never do.
 */
const isSynced = (message: LinearTicketMessage, visibility: LinearCommentVisibility): message is LinearSyncedMessage => {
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
 * 3. The pair is reserved PENDING in `linear_comment_links` (unique per message and per comment) with a UUID v4 chosen now (a pending pair of another issue
 *    or visibility is reserved again with a new one), and Linear is asked to post the comment with that id (`CommentCreateInput.id`). A retry after a lost
 *    answer reads that id back first, so it finds the comment it posted; a create Linear refuses is read back too before it is believed.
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
    const { settings, linkedAt } = linked.unwrap();
    if (!(command.visibility === 'PUBLIC' ? settings.content.publicMessages : settings.content.internalNotes)) return skipped('SWITCHED_OFF');

    const ticketIssue = await deps.ticketIssues.findByTicket(ticketId);
    if (ticketIssue.isNone()) {
      // The task that creates it (the ticket-opened consumer's, or none yet) was asked for no sooner than the opening, and no sooner than the link: its
      // consumer schedules it only for a linked product. The later of the two is the closest instant known to the request, so an old ticket whose issue is
      // asked for now does not start its wait spent. A ticket opened before the link never gets one by itself.
      const asked = new Date(Math.max(message.ticketOpenedAt.getTime(), linkedAt.getTime()));
      if (await deps.issueInProgress(ticketId)) return Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: asked });
      if (message.ticketOpenedAt.getTime() < linkedAt.getTime()) return skipped('NO_ISSUE');
      return Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'NOT_SEEN', since: message.ticketOpenedAt });
    }
    const issue = ticketIssue.unwrap();
    if (issue.status === 'DETACHED') return skipped('ISSUE_DETACHED'); // ADR-0124 §8: the ticket moved to another product, the sync with its issue ended
    if (issue.status === 'REMOVED') return skipped('ISSUE_REMOVED');
    const created = issue.created;
    if (created === undefined) return Ok({ kind: 'WAITING_FOR_ISSUE', issue: 'ON_ITS_WAY', since: issue.requestedAt });
    if (issue.productId !== productId) return skipped('NOT_LINKED'); // the issue belongs to the product's team it was created for (ADR-0124 §8)
    const access = await deps.accessTokens.accessToken(command.actor.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const { accessToken, workspaceId } = access.unwrap();
    if (settings.workspaceId !== workspaceId || issue.target.workspaceId !== workspaceId) return skipped('WORKSPACE_MISMATCH');

    const ctx = deps.contexts.create({ actor: command.actor });
    const target = { linearIssueId: created.id, visibility: command.visibility };
    const reserved = existing.isSome() ? await this.current(existing.unwrap(), target, ctx) : await this.reserve({ ticketId, productId, messageId, ...target }, ctx);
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
      // A concurrent run marked it first: the same comment (the same reserved id). Anything else leaves the pair pending: the next run finds the comment by id.
      const again = await deps.commentLinks.findByMessage(messageId);
      return again.isSome() && again.unwrap().posted ? skipped('ALREADY_POSTED') : this.failed(saved.unwrapErr(), ticketId, messageId);
    }
    deps.logger.info('linear_comment_posted', { ticketId, messageId, linearCommentId: pending.linearCommentId });
    return Ok({ kind: 'POSTED', linearCommentId: pending.linearCommentId });
  }

  /**
   * A stored pending pair, as it is when it is for the ticket's issue of now and the event's visibility; else reserved again for them with a new comment id
   * (the issue was created again, or the pair came from another event), never posting on a stale issue. A posted pair is returned as it is.
   */
  private async current(stored: LinearCommentLink, target: { readonly linearIssueId: string; readonly visibility: LinearCommentVisibility }, ctx: DomainContext): Promise<Result<LinearCommentLink, LinearCommentLinkInvalidError | ConcurrencyError>> {
    if (stored.posted || stored.matches(target)) return Ok(stored);
    const again = stored.reserveAgain({ ...target, linearCommentId: this.deps.newCommentId() }, ctx);
    if (again.isErr()) return Err(again.unwrapErr());
    const saved = await this.deps.commentLinks.save(stored);
    if (saved.isErr()) return Err(saved.unwrapErr()); // a concurrent run changed it: the retry reads it again
    const reread = await this.deps.commentLinks.findByMessage(stored.messageId);
    return reread.isSome() ? Ok(reread.unwrap()) : Err(new ConcurrencyError('LinearCommentLink', stored.messageId));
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
