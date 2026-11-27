import type { AppLogger } from '../../shared/application/app-logger.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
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
 * connects again, and the sync stops meanwhile. Already REVOKED, gone, or replaced by another workspace since the delivery: nothing to do. A connection
 * changed meanwhile (a refresh rotated it) is retried.
 */
export class LinearAppRevokedHandler implements LinearWebhookKindHandler<'APP_REVOKED'> {
  readonly kind = 'APP_REVOKED';

  constructor(private readonly deps: LinearAppRevokedHandlerDeps) {}

  async handle(_event: LinearAppRevoked, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    const found = await this.deps.connections.find();
    if (found.isNone()) return DONE;
    const connection = found.unwrap();
    if (connection.workspace.id !== ctx.workspaceId) return DONE;
    const domain = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: ctx.tenantId, reason: 'linear-app-revoked' } });
    if (!connection.markRevoked(domain)) return DONE;
    const saved = await this.deps.unitOfWork.run(() => this.deps.connections.save(connection));
    if (saved.isErr()) return { kind: 'RETRY' };
    this.deps.logger.warn('linear_connection_revoked', { connectionId: connection.id, source: 'WEBHOOK' });
    return DONE;
  }
}

/** A diagnostic line (debug level, off by default): ids and closed codes only (observability-logging: no PII at debug either). */
export type LinearWebhookDebug = (event: string, fields: Readonly<Record<string, string>>) => void;

/**
 * ADR-0124 §6: a change of an issue of the workspace. The seam of the status sync (T7), which will map the state to the ticket's status; until then the
 * change is taken and dropped.
 */
export class LinearIssueChangeHandler implements LinearWebhookKindHandler<'ISSUE'> {
  readonly kind = 'ISSUE';

  constructor(private readonly deps: { readonly debug: LinearWebhookDebug }) {}

  handle(event: LinearIssueChange, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    this.deps.debug('linear_issue_change_received', { deliveryId: ctx.deliveryId, issueId: event.issueId, action: event.action });
    return Promise.resolve(DONE);
  }
}

/**
 * ADR-0124 §3: a comment of the workspace. The seam of the comment sync (T6), which will map its author to an agent and add it to the ticket; until then the
 * comment is taken and dropped. Its body and its author's e-mail are never logged.
 */
export class LinearCommentChangeHandler implements LinearWebhookKindHandler<'COMMENT'> {
  readonly kind = 'COMMENT';

  constructor(private readonly deps: { readonly debug: LinearWebhookDebug }) {}

  handle(event: LinearCommentChange, ctx: LinearWebhookContext): Promise<LinearWebhookOutcome> {
    this.deps.debug('linear_comment_received', { deliveryId: ctx.deliveryId, commentId: event.commentId, action: event.action });
    return Promise.resolve(DONE);
  }
}
