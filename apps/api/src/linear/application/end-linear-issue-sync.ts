import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { LinearTicketIssueRepository } from '../domain/linear-ticket-issue.repository.js';
import type { LinearConnectionRevokedError, LinearUnavailableError } from '../domain/linear.errors.js';
import { LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { LinearDerivedIdPurpose } from './apply-linear-issue-state.js';
import type { LinearAccessError, LinearAccessTokens } from './linear-access-tokens.js';
import { LINEAR_COPY } from './linear-copy.js';
import { failureOf } from './open-linear-issue.js';
import type { LinearComments } from './ports/linear-comments.js';

export interface DetachLinearIssueDeps {
  readonly ticketIssues: LinearTicketIssueRepository;
  readonly contexts: DomainContextFactory;
  readonly unitOfWork: UnitOfWork;
}

/** The SYSTEM, for the ticket that MOVED (the origin of the move, ADR-0095 §3), never the new one. */
export interface DetachLinearIssueCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  readonly correlationId?: string;
  readonly causationId?: string;
}

/** `farewell`: the link had an issue in Linear, so it gets its last comment (`PostLinearMoveNotice`); a pending one had none known. */
export type DetachLinearIssueOutcome = { readonly kind: 'DETACHED'; readonly farewell: boolean } | { readonly kind: 'ALREADY_DETACHED' } | { readonly kind: 'NO_ISSUE' };

/**
 * ADR-0124 §8: a ticket moved to another product ends the sync with its Linear issue. A move opens a NEW ticket in the destination (ADR-0095 §1), which gets
 * an issue of its own through `ticketing.ticket-opened` like any new ticket of a linked product; the moved ticket's link becomes DETACHED, kept as history,
 * and no path takes it for a ticket's issue again (comments and state changes either way, a second issue). Nothing is asked of Linear here: its last comment
 * is a task of its own, so Linear being down never holds the move back. A link changed meanwhile (the creation task marking it created) is a conflict for
 * the caller to try again.
 */
export class DetachLinearIssue {
  constructor(private readonly deps: DetachLinearIssueDeps) {}

  async execute(command: DetachLinearIssueCommand): Promise<Result<DetachLinearIssueOutcome, ConcurrencyError>> {
    const { deps } = this;
    const found = await deps.ticketIssues.findByTicket(command.ticketId);
    if (found.isNone()) return Ok({ kind: 'NO_ISSUE' });
    const link = found.unwrap();
    const farewell = link.created !== undefined;
    const ctx = deps.contexts.create({ actor: command.actor, correlationId: command.correlationId, causationId: command.causationId });
    if (!link.detach(ctx).unwrap()) return Ok({ kind: 'ALREADY_DETACHED' });
    const saved = await deps.unitOfWork.run(() => deps.ticketIssues.save(link));
    return saved.isErr() ? Err(saved.unwrapErr()) : Ok({ kind: 'DETACHED', farewell });
  }
}

export interface PostLinearMoveNoticeDeps {
  readonly accessTokens: LinearAccessTokens;
  readonly ticketIssues: Pick<LinearTicketIssueRepository, 'findByTicket'>;
  readonly comments: LinearComments;
  readonly clock: Clock;
  /** A UUID v4 derived from the link's id: the comment's id in Linear (`CommentCreateInput.id`), the same on every try. */
  readonly derivedId: (purpose: LinearDerivedIdPurpose, key: string) => string;
}

export interface PostLinearMoveNoticeCommand {
  readonly tenantId: TenantId;
  readonly ticketId: string;
}

/** Why nothing was posted, a closed set (safe to log): no detached link with an issue in Linear; or the organization is connected to another workspace now. */
export type PostLinearMoveNoticeSkip = 'NO_ISSUE' | 'WORKSPACE_MISMATCH';

export type PostLinearMoveNoticeOutcome = { readonly kind: 'POSTED' } | { readonly kind: 'SKIPPED'; readonly reason: PostLinearMoveNoticeSkip };

export type PostLinearMoveNoticeError = LinearAccessError | LinearConnectionRevokedError | LinearUnavailableError | LinearUnexpectedResponseError;

/**
 * ADR-0124 §8: the last comment on the issue of a ticket moved to another product, by the app (no `createAsUser`): fixed words that say the ticket moved,
 * never which product it went to, nor anything of the ticket. The issue's state is not touched. Its id is derived from the link, so a retry after a lost
 * answer finds it instead of posting a second; a create Linear refuses is read back before it is believed. Any failure of Linear is answered for the task.
 */
export class PostLinearMoveNotice {
  constructor(private readonly deps: PostLinearMoveNoticeDeps) {}

  async execute(command: PostLinearMoveNoticeCommand): Promise<Result<PostLinearMoveNoticeOutcome, PostLinearMoveNoticeError>> {
    const { deps } = this;
    const ticketId = canonicalUuid(command.ticketId);
    const found = ticketId === undefined ? undefined : await deps.ticketIssues.findByTicket(ticketId);
    const link = found?.isSome() === true ? found.unwrap() : undefined;
    const issue = link?.detachedIssue;
    if (link === undefined || issue === undefined) return Ok({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
    const access = await deps.accessTokens.accessToken(command.tenantId);
    if (access.isErr()) return Err(access.unwrapErr());
    const { accessToken, workspaceId } = access.unwrap();
    if (link.target.workspaceId !== workspaceId) return Ok({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });

    const now = deps.clock.now();
    const id = deps.derivedId('MOVE_NOTICE', link.id);
    const before = await deps.comments.findComment(accessToken, id, now);
    if (before.kind !== 'OK') return Err(failureOf(before));
    if (before.value !== null) return Ok({ kind: 'POSTED' });
    const posted = await deps.comments.createComment(accessToken, { id, issueId: issue.id, body: LINEAR_COPY.ticketMovedAway }, now);
    if (posted.kind === 'OK') return Ok({ kind: 'POSTED' });
    if (posted.kind !== 'UNEXPECTED') return Err(failureOf(posted));
    const after = await deps.comments.findComment(accessToken, id, now);
    if (after.kind !== 'OK') return Err(failureOf(after));
    return after.value === null ? Err(new LinearUnexpectedResponseError()) : Ok({ kind: 'POSTED' });
  }
}
