import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { LinearClientRejectedError, LinearCommentLinkInvalidError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import type { ApplyLinearIssueState } from './apply-linear-issue-state.js';
import type { ImportLinearComment } from './import-linear-comment.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import type { LinearAppRevoked, LinearCommentChange, LinearIssueChange } from './linear-webhook-events.js';
import { LINEAR_WEBHOOK_DONE as DONE } from './linear-webhook-router.js';
import type { LinearWebhookContext, LinearWebhookKindHandler, LinearWebhookOutcome } from './linear-webhook-router.js';

export interface LinearAppRevokedHandlerDeps {
  readonly connections: Pick<LinearConnectionRepository, 'find' | 'save'>;
  readonly contexts: DomainContextFactory;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
}

/**
 * ADR-0124 §7: the installation's OAuth app was de-authorized from the workspace («OAuthApp revoked»). The organization's connection to THAT workspace
 * becomes REVOKED through the aggregate (`markRevoked`, `linear.connection-revoked`), as when Linear refuses its refresh token: it stays until an administrator
 * connects again, and the sync stops meanwhile. Nothing to do when the connection is already REVOKED, gone, of another workspace, or made after the
 * delivery was received (the workspace was connected again since, with a fresh grant the delivery does not speak of; a retry can run hours later).
 * A connection changed meanwhile (a version conflict: a refresh rotated it) is retried, with an info line. Any other failure of the save is a fault: logged
 * at warn level with the ids and thrown, so the scheduler retries it within `LINEAR_WEBHOOK_RETRY` and then gives up (logged by the runner).
 */
export class LinearAppRevokedHandler implements LinearWebhookKindHandler<'APP_REVOKED'> {
  readonly kind = 'APP_REVOKED';

  constructor(private readonly deps: LinearAppRevokedHandlerDeps) {}

  async handle(_event: LinearAppRevoked, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    const found = await this.deps.connections.find();
    if (found.isNone()) return DONE;
    const connection = found.unwrap();
    if (connection.workspace.id !== ctx.workspaceId) return DONE;
    const ids = { connectionId: connection.id, deliveryId: ctx.deliveryId };
    if (connection.connectedAt.getTime() > ctx.receivedAt.getTime()) {
      this.deps.logger.info('linear_revocation_stale', ids);
      return DONE;
    }
    const domain = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: ctx.tenantId, reason: 'linear-app-revoked' } });
    if (!connection.markRevoked(domain)) return DONE;
    const saved = await this.deps.unitOfWork.run(() => this.deps.connections.save(connection)).catch((error: unknown) => {
      this.deps.logger.warn('linear_revocation_failed', { ...ids, errorName: error instanceof Error ? error.name : 'Unknown' });
      throw error;
    });
    if (saved.isErr()) {
      // The repository's only Err: the connection changed since it was read (a refresh rotated it). Read again on the next run.
      this.deps.logger.info('linear_revocation_conflict', ids);
      return { kind: 'RETRY' };
    }
    this.deps.logger.warn('linear_connection_revoked', { connectionId: connection.id, source: 'WEBHOOK' });
    return DONE;
  }
}

/** The failures after which there is nothing to take in: the organization's connection is gone, revoked, or its OAuth client refused. */
const NOTHING_TO_TAKE_IN = [LinearNotConnectedError, LinearConnectionRevokedError, LinearClientRejectedError] as const;

/** What the issue handler needs: `ApplyLinearIssueState`, and the logger of its outcomes. */
export interface LinearIssueChangeHandlerDeps {
  readonly applyState: Pick<ApplyLinearIssueState, 'execute'>;
  readonly logger: AppLogger;
}

/**
 * ADR-0124 §6: a change of an issue of the workspace moves its ticket through `ApplyLinearIssueState`, in the delivery's organization and workspace. Applied,
 * refused (the ticket stays, a note says why), answered (a person with no agent account) or nothing to do: done, logged with ids and closed codes. Linear
 * unavailable (when it said), an answer it does not read, or a lost race: retried within the task's attempts. No connection, a revoked one or a refused
 * OAuth client: done (`linear_issue_state_not_connected`). Any other error is retried and warned with its code. Never a person's address.
 */
export class LinearIssueChangeHandler implements LinearWebhookKindHandler<'ISSUE'> {
  readonly kind = 'ISSUE';

  constructor(private readonly deps: LinearIssueChangeHandlerDeps) {}

  async handle(event: LinearIssueChange, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    const ids = { deliveryId: ctx.deliveryId, issueId: event.issueId };
    const applied = await this.deps.applyState.execute({ tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, deliveryId: ctx.deliveryId, change: event });
    if (applied.isOk()) {
      const outcome = applied.unwrap();
      if (outcome.kind === 'APPLIED') this.deps.logger.info('linear_issue_state_applied', { ...ids, toStatusId: outcome.toStatusId, by: outcome.by });
      else if (outcome.kind === 'REFUSED') this.deps.logger.info('linear_issue_state_refused', { ...ids, reason: outcome.reason });
      else if (outcome.kind === 'AUTHOR_UNMAPPED') this.deps.logger.info('linear_issue_state_unmapped', ids);
      else this.deps.logger.info('linear_issue_state_skipped', { ...ids, reason: outcome.reason });
      return DONE;
    }
    const error = applied.unwrapErr();
    if (error instanceof LinearUnavailableError) return error.retryAt === undefined ? { kind: 'RETRY' } : { kind: 'RETRY', at: error.retryAt };
    if (error instanceof LinearUnexpectedResponseError || error instanceof ConcurrencyError) return { kind: 'RETRY' };
    if (NOTHING_TO_TAKE_IN.some((kind) => error instanceof kind)) {
      this.deps.logger.info('linear_issue_state_not_connected', { ...ids, code: error.code });
      return DONE;
    }
    this.deps.logger.warn('linear_issue_state_failed', { ...ids, code: (error as { readonly code: string }).code });
    return { kind: 'RETRY' };
  }
}

/** What the comment handler needs: `ImportLinearComment`, and the logger of its outcomes. */
export interface LinearCommentChangeHandlerDeps {
  readonly importComment: Pick<ImportLinearComment, 'execute'>;
  readonly logger: AppLogger;
}


/**
 * ADR-0124 §3, §5: a comment of the workspace enters its ticket through `ImportLinearComment`, in the delivery's organization and workspace. Imported, refused
 * and answered, or nothing to do (a closed reason, `linear_comment_skipped`): done. Linear unavailable (when it said, at that time), an answer it does not
 * read, or a lost race: retried within the task's attempts (`LINEAR_WEBHOOK_RETRY`; the last one gives up, logged). No connection, a revoked one, or a refused
 * OAuth client: done (`linear_comment_not_connected`), nothing can be taken in. A pair the model refuses (a bug): done, warned, since a retry cannot change it.
 * Only those refusals end a comment for good: any other error is retried, warned with its code, and a fault the import throws goes through to the task.
 * Its body and its author's e-mail are never logged.
 */
export class LinearCommentChangeHandler implements LinearWebhookKindHandler<'COMMENT'> {
  readonly kind = 'COMMENT';

  constructor(private readonly deps: LinearCommentChangeHandlerDeps) {}

  async handle(event: LinearCommentChange, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    const ids = { deliveryId: ctx.deliveryId, commentId: event.commentId };
    const imported = await this.deps.importComment.execute({ tenantId: ctx.tenantId, workspaceId: ctx.workspaceId, deliveryId: ctx.deliveryId, comment: event });
    if (imported.isOk()) {
      const outcome = imported.unwrap();
      if (outcome.kind === 'SKIPPED') this.deps.logger.info('linear_comment_skipped', { ...ids, reason: outcome.reason });
      return DONE;
    }
    const error = imported.unwrapErr();
    if (error instanceof LinearUnavailableError) return error.retryAt === undefined ? { kind: 'RETRY' } : { kind: 'RETRY', at: error.retryAt };
    if (error instanceof LinearUnexpectedResponseError || error instanceof ConcurrencyError) return { kind: 'RETRY' };
    if (NOTHING_TO_TAKE_IN.some((kind) => error instanceof kind)) {
      this.deps.logger.info('linear_comment_not_connected', { ...ids, code: error.code });
      return DONE;
    }
    if (error instanceof LinearCommentLinkInvalidError) {
      this.deps.logger.warn('linear_comment_not_imported', { ...ids, code: error.code });
      return DONE;
    }
    // Not a refusal this handler knows (a variant the union may grow to hold): never dropped in silence, tried again within the task's attempts.
    this.deps.logger.warn('linear_comment_import_failed', { ...ids, code: (error as { readonly code: string }).code });
    return { kind: 'RETRY' };
  }
}
