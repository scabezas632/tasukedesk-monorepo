import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { LinearCommentLink } from '../domain/linear-comment-link.js';
import type { LinearCommentImportReason } from '../domain/linear-comment-link.js';
import type { LinearCommentLinkRepository } from '../domain/linear-comment-link.repository.js';
import { LinearCommentRefusal } from '../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalReason } from '../domain/linear-comment-refusal.js';
import type { LinearCommentRefusalRepository } from '../domain/linear-comment-refusal.repository.js';
import type { LinearProductLinkRepository } from '../domain/linear-product-link.repository.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import { LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearCommentLinkInvalidError, LinearConnectionRevokedError, LinearUnavailableError } from '../domain/linear.errors.js';
import type { LinearAccess, LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { messageBodyOfLinearComment } from './linear-comment-body.js';
import { LINEAR_COPY } from './linear-copy.js';
import type { LinearCommentChange } from './linear-webhook-events.js';
import { failureOf } from './open-linear-issue.js';
import type { LinearComments } from './ports/linear-comments.js';
import type { LinearAgentActor, LinearAgentDirectory, LinearTicketWriter, LinearWriteRefusal } from './ports/linear-ticket-writer.js';
import type { LinearUsers } from './ports/linear-users.js';

export interface ImportLinearCommentDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly links: Pick<LinearProductLinkRepository, 'findByProduct'>;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByLinearIssue'>;
  readonly commentLinks: LinearCommentLinkRepository;
  readonly refusals: LinearCommentRefusalRepository;
  readonly users: LinearUsers;
  readonly agents: LinearAgentDirectory;
  readonly tickets: LinearTicketWriter;
  readonly comments: LinearComments;
  readonly unitOfWork: UnitOfWork;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  /** A UUID v4 for the notice's `CommentCreateInput.id` (Linear's format), chosen before Linear is asked. */
  readonly newCommentId: () => string;
  readonly logger: AppLogger;
}

/** A comment of the workspace, as a verified delivery of it brought it, in the organization the workspace resolved to. */
export interface ImportLinearCommentCommand {
  readonly tenantId: TenantId;
  /** The workspace of the delivery: the issue, the product's link and the connection must all be of it. */
  readonly workspaceId: string;
  /** The delivery, as the correlation of what the comment writes. */
  readonly deliveryId: string;
  readonly comment: LinearCommentChange;
}

/**
 * Why nothing entered and nothing was answered, a closed set (safe to log): not a creation (§5: edits and deletions never sync); already imported, or a comment
 * Tasuke posted itself, or Tasuke's own notice, or a comment refused and answered already; no ticket's created issue; another workspace; the product no longer
 * linked; no person wrote it (an integration, an external user or an app: answering it could start a loop with another app).
 */
export type LinearCommentImportSkip = 'NOT_CREATED' | 'ALREADY_IMPORTED' | 'OWN_COMMENT' | 'OWN_NOTICE' | 'ALREADY_REFUSED' | 'NO_ISSUE' | 'WORKSPACE_MISMATCH' | 'NOT_LINKED' | 'NO_AUTHOR';

export type ImportLinearCommentOutcome =
  | { readonly kind: 'IMPORTED'; readonly messageId: string; readonly reason: LinearCommentImportReason }
  | { readonly kind: 'REFUSED'; readonly reason: LinearCommentRefusalReason }
  | { readonly kind: 'SKIPPED'; readonly reason: LinearCommentImportSkip };

export type ImportLinearCommentError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError | LinearCommentLinkInvalidError | ConcurrencyError;

type Outcome = Result<ImportLinearCommentOutcome, ImportLinearCommentError>;
const skipped = (reason: LinearCommentImportSkip): Outcome => Ok({ kind: 'SKIPPED', reason });

/** What the ticket and its issue are, once resolved from the comment's issue. */
interface Target {
  readonly ticketId: string;
  readonly productId: string;
  readonly linearIssueId: string;
}

/** Why a unit of work that writes the message rolled back: the ticketing context refused the write, or the pair could not be kept. */
type WriteFailure = { readonly kind: 'REFUSED'; readonly refusal: LinearWriteRefusal } | { readonly kind: 'PAIR'; readonly error: LinearCommentLinkInvalidError | ConcurrencyError };

/**
 * ADR-0124 §3, §5: a comment written in Linear on a ticket's issue enters the ticket once, as a message of the agent its author is (golden rule 3).
 * 1. Only a creation counts. A comment already paired with a message (imported before, or one Tasuke posted), Tasuke's own notice, or one refused and answered,
 *    is done: the pair and the refusal are unique per Linear comment, so a replayed delivery (its id is not signed) never imports twice.
 * 2. The issue is a ticket's CREATED issue, of the delivery's workspace; the product is still linked to it, and the organization connected to it.
 * 3. The author, read from Linear with the access token (an app is no person, whatever address it has), is mapped by e-mail to an ACTIVE agent of the organization, whose roles and teams
 *    come from Tasuke (golden rule 9). No person (an integration, an external user, an app) is done in silence; nobody of Tasuke is refused.
 * 4. The product's mode: an internal note through `AddInternalNote` (the default), or a public reply through `ReplyToCustomer` (golden rule 1: that use case
 *    authorizes, the undo window holds, golden rule 4); a reply it refuses becomes the agent's internal note, never a way around it.
 * 5. The message and its pair (`linear_comment_links`, origin LINEAR) are written in ONE unit of work: either both are there or neither, so the message is never
 *    posted back to Linear (§4) and the comment never imported twice. A refused write rolls its unit of work back whole, before the note is tried.
 * 6. A refused comment (unmapped author, or a write the ticketing context refused) is kept once in `linear_comment_refusals` and answered once by the app on
 *    the issue, with a notice whose id Tasuke chose: a retry finds it instead of posting a second, and its webhook coming back is known as Tasuke's.
 * Logs carry ids and closed sets only: never the comment's text nor its author's address.
 */
export class ImportLinearComment {
  constructor(private readonly deps: ImportLinearCommentDeps) {}

  async execute(command: ImportLinearCommentCommand): Promise<Outcome> {
    const { deps } = this;
    const { comment } = command;
    if (comment.action !== 'create') return skipped('NOT_CREATED');
    if (comment.issueId === null) return skipped('NO_ISSUE');
    const paired = await deps.commentLinks.findByLinearComment(comment.commentId);
    if (paired.isSome()) return skipped(paired.unwrap().origin === 'TASUKE' ? 'OWN_COMMENT' : 'ALREADY_IMPORTED');
    if ((await deps.refusals.findByNotice(comment.commentId)).isSome()) return skipped('OWN_NOTICE');
    const refused = await deps.refusals.findByLinearComment(comment.commentId);
    if (refused.isSome() && refused.unwrap().noticePosted) return skipped('ALREADY_REFUSED');

    const found = await deps.ticketIssues.findByLinearIssue(comment.issueId);
    const created = found.isSome() ? found.unwrap().created : undefined;
    if (found.isNone() || created === undefined) return skipped('NO_ISSUE');
    const issue = found.unwrap();
    if (issue.target.workspaceId !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');
    const linked = await deps.links.findByProduct(issue.productId);
    if (linked.isNone()) return skipped('NOT_LINKED');
    const { settings } = linked.unwrap();
    if (settings.workspaceId !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');
    const access = await deps.accessTokens.accessToken(command.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    if (access.unwrap().workspaceId !== command.workspaceId) return skipped('WORKSPACE_MISMATCH');
    const target: Target = { ticketId: issue.ticketId, productId: issue.productId, linearIssueId: created.id };
    // A refusal kept while its notice was not taken: answer it now, without mapping the author again.
    if (refused.isSome()) return this.answered(refused.unwrap(), access.unwrap(), command);

    if (comment.userId === null) return skipped('NO_AUTHOR');
    if (comment.userId === access.unwrap().appActorId) return skipped('OWN_COMMENT');
    const author = await this.authorOf(comment.userId, access.unwrap());
    if (author.isErr()) return Err(author.unwrapErr());
    const agent = author.unwrap();
    if (agent === 'NO_PERSON') return skipped('NO_AUTHOR');
    if (agent.isNone()) return this.refuse(target, 'AUTHOR_UNMAPPED', access.unwrap(), command);

    const write = { actor: agent.unwrap(), ticketId: target.ticketId, body: messageBodyOfLinearComment(comment.body), correlationId: command.deliveryId };
    let reason: LinearCommentImportReason = 'NOTE';
    if (settings.commentMode === 'PUBLIC_REPLY') {
      const replied = await this.written(target, comment.commentId, 'REPLY', () => deps.tickets.replyToCustomer(write), agent.unwrap());
      if (replied.isOk()) return this.imported(target, comment.commentId, replied.unwrap(), 'REPLY');
      const failure = replied.unwrapErr();
      if (failure.kind === 'PAIR' || failure.refusal === 'CONFLICT') return Err(this.errorOf(failure));
      reason = 'NOTE_REPLY_REFUSED'; // ADR-0124 §3: not of the owning help desk (or any refusal of the reply): the comment enters as an internal note
    }
    const noted = await this.written(target, comment.commentId, reason, () => deps.tickets.addInternalNote(write), agent.unwrap());
    if (noted.isOk()) return this.imported(target, comment.commentId, noted.unwrap(), reason);
    const failure = noted.unwrapErr();
    if (failure.kind === 'PAIR' || failure.refusal === 'CONFLICT') return Err(this.errorOf(failure));
    return this.refuse(target, 'NOT_ALLOWED', access.unwrap(), command);
  }

  /**
   * The comment's author as an active agent, `None` for nobody of Tasuke, or `NO_PERSON` for an app of the workspace. Linear is always asked who the user is,
   * even when the webhook carried an e-mail: only Linear says whether the user is an app (an app's account has an address too), and the address it has now
   * is the one mapped. A user Linear no longer has, or has suspended, maps to nobody.
   */
  private async authorOf(userId: string, access: LinearAccess): Promise<Result<Option<LinearAgentActor> | 'NO_PERSON', ImportLinearCommentError>> {
    const user = await this.deps.users.findUser(access.accessToken, userId, this.deps.clock.now());
    if (user.kind !== 'OK') return Err(failureOf(user));
    if (user.value === null) return Ok(None);
    if (user.value.app) return Ok('NO_PERSON');
    return Ok(await this.deps.agents.activeAgentByEmail(user.value.email));
  }

  /**
   * One unit of work: the message through the ticketing use case, then its pair with the comment. A refusal of the use case, or a pair that cannot be kept
   * (the comment imported meanwhile by another delivery: the unique index), rolls the whole of it back, the message included.
   */
  private written(
    target: Target,
    linearCommentId: string,
    reason: LinearCommentImportReason,
    write: () => Promise<Result<{ readonly messageId: string }, LinearWriteRefusal>>,
    agent: LinearAgentActor,
  ): Promise<Result<string, WriteFailure>> {
    return this.deps.unitOfWork.run(async (): Promise<Result<string, WriteFailure>> => {
      const message = await write();
      if (message.isErr()) return Err({ kind: 'REFUSED', refusal: message.unwrapErr() });
      const { messageId } = message.unwrap();
      const visibility = reason === 'REPLY' ? 'PUBLIC' : 'INTERNAL';
      const pair = LinearCommentLink.imported({ ...target, messageId, visibility, linearCommentId, reason }, this.deps.contexts.create({ actor: agent }));
      if (pair.isErr()) return Err({ kind: 'PAIR', error: pair.unwrapErr() });
      const saved = await this.deps.commentLinks.save(pair.unwrap());
      if (saved.isErr()) return Err({ kind: 'PAIR', error: saved.unwrapErr() });
      return Ok(messageId);
    });
  }

  private errorOf(failure: WriteFailure): LinearCommentLinkInvalidError | ConcurrencyError {
    return failure.kind === 'PAIR' ? failure.error : new ConcurrencyError('LinearCommentLink', 'ticket');
  }

  private imported(target: Target, linearCommentId: string, messageId: string, reason: LinearCommentImportReason): Outcome {
    this.deps.logger.info('linear_comment_imported', { ticketId: target.ticketId, messageId, linearCommentId, reason });
    return Ok({ kind: 'IMPORTED', messageId, reason });
  }

  /** The comment refused once (a concurrent run's refusal goes on instead), then answered. */
  private async refuse(target: Target, reason: LinearCommentRefusalReason, access: LinearAccess, command: ImportLinearCommentCommand): Promise<Outcome> {
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'linear-webhook' }, correlationId: command.deliveryId });
    const refusal = LinearCommentRefusal.refuse({ ...target, linearCommentId: command.comment.commentId, noticeCommentId: this.deps.newCommentId(), reason }, ctx);
    if (refusal.isErr()) return Err(refusal.unwrapErr());
    const saved = await this.deps.refusals.save(refusal.unwrap());
    if (saved.isErr() && !(saved.unwrapErr() instanceof ConcurrencyError)) return Err(saved.unwrapErr());
    // Read back: the stored refusal is the one to go on with, ours or a concurrent run's (the unique index let one in).
    const stored = await this.deps.refusals.findByLinearComment(command.comment.commentId);
    if (stored.isNone()) return Err(saved.isErr() ? saved.unwrapErr() : new ConcurrencyError('LinearCommentRefusal', command.comment.commentId));
    return this.answered(stored.unwrap(), access, command);
  }

  /**
   * The refusal's notice on the issue, by the app (no `createAsUser`), with the id it was given: found if an earlier try posted it, else posted; a refused
   * create is read back before it is believed. Then the refusal is kept as answered. Any failure of Linear leaves it pending for the next delivery's try.
   */
  private async answered(refusal: LinearCommentRefusal, access: LinearAccess, command: ImportLinearCommentCommand): Promise<Outcome> {
    const { comments, clock } = this.deps;
    const now = clock.now();
    const id = refusal.noticeCommentId;
    const notice = await (async (): Promise<Result<{ readonly id: string }, ImportLinearCommentError>> => {
      const before = await comments.findComment(access.accessToken, id, now);
      if (before.kind !== 'OK') return Err(failureOf(before));
      if (before.value !== null) return Ok(before.value);
      const body = refusal.reason === 'AUTHOR_UNMAPPED' ? LINEAR_COPY.refusedUnmapped : LINEAR_COPY.refusedNotAllowed;
      const posted = await comments.createComment(access.accessToken, { id, issueId: refusal.linearIssueId, body }, now);
      if (posted.kind === 'OK') return Ok(posted.value);
      if (posted.kind !== 'UNEXPECTED') return Err(failureOf(posted));
      const after = await comments.findComment(access.accessToken, id, now);
      if (after.kind !== 'OK') return Err(failureOf(after));
      return after.value === null ? Err(new LinearUnexpectedResponseError()) : Ok(after.value);
    })();
    if (notice.isErr()) return Err(notice.unwrapErr());
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'linear-webhook' } });
    const marked = refusal.markNoticePosted(notice.unwrap(), ctx);
    if (marked.isErr()) return Err(marked.unwrapErr());
    const saved = await this.deps.refusals.save(refusal);
    if (saved.isErr()) {
      const again = await this.deps.refusals.findByLinearComment(command.comment.commentId);
      if (!(again.isSome() && again.unwrap().noticePosted)) return Err(saved.unwrapErr());
    }
    this.deps.logger.info('linear_comment_refused', { linearCommentId: command.comment.commentId, noticeCommentId: id, reason: refusal.reason });
    return Ok({ kind: 'REFUSED', reason: refusal.reason });
  }
}
