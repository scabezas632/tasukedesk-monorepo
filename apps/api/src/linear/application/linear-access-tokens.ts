import type { AppLogger } from '../../shared/application/app-logger.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { LinearConnection } from '../domain/linear-connection.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import { LinearClientRejectedError, LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../domain/linear.errors.js';
import { linearAccessTokenContext, linearRefreshTokenContext } from './linear-token-contexts.js';
import type { LinearAuthorizer } from './ports/linear-oauth.js';

/** A valid access token of the organization's connection, with who the app is in Linear and the workspace: what the sync tasks call Linear with. */
export interface LinearAccess {
  readonly accessToken: string;
  /**
   * The `viewer.id` of the app actor. ASSUMPTION still to confirm against real webhooks (ADR-0124 §7; Linear documents only that actor=app mutations «will
   * be performed by the app»): a change Tasuke made through the app arrives with `actor.id` (or, for a comment, `data.userId`) equal to this id, which is
   * how `AcceptLinearWebhook` ignores Tasuke's own changes; the comments Tasuke posted are also known by their ids (`linear_comment_links`).
   */
  readonly appActorId: string;
  readonly workspaceId: string;
}

/**
 * `LinearClientRejectedError` (the installation's client secret is wrong) and `LinearUnexpectedResponseError` (a refreshed pair that cannot be kept) are not
 * transient: a caller does not retry them.
 */
export type LinearAccessError = LinearNotConnectedError | LinearConnectionRevokedError | LinearUnavailableError | LinearClientRejectedError | LinearUnexpectedResponseError;

/** Application port for the later tasks of ADR-0124: a valid access token of the organization, never the refresh token. Server-only (golden rule 10). */
export interface LinearAccessTokens {
  accessToken(tenantId: TenantId): Promise<Result<LinearAccess, LinearAccessError>>;
}

export interface RefreshingLinearAccessTokensDeps {
  readonly connections: LinearConnectionRepository;
  readonly authorizer: LinearAuthorizer;
  readonly sealer: SecretSealer;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
}

/** A read, a refresh and a save that lost the race to another refresh is read again; after this many reads the caller gets "unavailable" (and retries later). */
const MAX_ATTEMPTS = 3;

/**
 * `LinearAccessTokens` over the stored connection: the access token as it is while it is valid beyond five minutes, else a refresh. Linear rotates the
 * refresh token on every refresh, so the new pair is saved conditionally on the version that was read: when another refresh committed first, this one's
 * save is refused and the connection is read again, so the newest refresh token is never overwritten by an older one (Linear accepts a refresh token
 * again for 30 minutes, so the loser's own call did not break the winner's pair). A refused refresh token (`invalid_grant`) marks the connection REVOKED
 * (`linear.connection-revoked`), unless another refresh committed meanwhile. A refused OAuth client (`invalid_client`) is a configuration error, answered at
 * once and never retried. Tokens are only ever unsealed here, never logged.
 */
export class RefreshingLinearAccessTokens implements LinearAccessTokens {
  constructor(private readonly deps: RefreshingLinearAccessTokensDeps) {}

  async accessToken(tenantId: TenantId): Promise<Result<LinearAccess, LinearAccessError>> {
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      const outcome = await this.once(tenantId);
      if (outcome !== 'RACED') return outcome;
    }
    this.deps.logger.warn('linear_token_refresh_contended', { attempts: MAX_ATTEMPTS });
    return Err(new LinearUnavailableError());
  }

  private async once(tenantId: TenantId): Promise<Result<LinearAccess, LinearAccessError> | 'RACED'> {
    const { connections, sealer, clock, authorizer } = this.deps;
    const found = await connections.find();
    if (found.isNone()) return Err(new LinearNotConnectedError());
    const connection = found.unwrap();
    if (connection.status === 'REVOKED') return Err(new LinearConnectionRevokedError());
    if (!connection.needsRefresh(clock.now())) return Ok(this.accessOf(connection, await sealer.unseal(connection.tokens.accessToken, linearAccessTokenContext(tenantId))));

    const refreshToken = await sealer.unseal(connection.tokens.refreshToken, linearRefreshTokenContext(tenantId));
    const refreshed = await authorizer.refresh(refreshToken, clock.now());
    if (refreshed.kind === 'UNAVAILABLE') return Err(new LinearUnavailableError(refreshed.retryAt));
    if (refreshed.kind === 'CLIENT_REJECTED') {
      // The stored connection is fine; the installation's OAuth client is not. Nothing is changed, and an operator must fix the configuration.
      this.deps.logger.error('linear_client_rejected');
      return Err(new LinearClientRejectedError());
    }
    if (refreshed.kind === 'REVOKED') {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId, reason: 'linear-token-refresh' } });
      if (!connection.markRevoked(ctx)) return Err(new LinearConnectionRevokedError());
      const saved = await this.deps.unitOfWork.run(() => connections.save(connection));
      if (saved.isErr()) return 'RACED';
      this.deps.logger.warn('linear_connection_revoked', { connectionId: connection.id });
      return Err(new LinearConnectionRevokedError());
    }

    const [access, refresh] = await Promise.all([sealer.seal(refreshed.accessToken, linearAccessTokenContext(tenantId)), sealer.seal(refreshed.refreshToken, linearRefreshTokenContext(tenantId))]);
    // The installation lost its master key since the connection was made: a fault of the installation, never an outcome of the caller.
    if (access.isErr() || refresh.isErr()) throw new Error('The Linear tokens cannot be sealed: the installation has no master key');
    // Linear has already rotated the refresh token: a lifetime that makes no date (NaN, an overflow) must not discard the new pair, or the stored refresh
    // token would be the dead one. The access token is kept as due now, so the next call refreshes again.
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + refreshed.expiresInSeconds * 1000);
    const accessExpiresAt = Number.isFinite(expiresAt.getTime()) ? expiresAt : now;
    const rotated = connection.rotateTokens({ accessToken: access.unwrap(), refreshToken: refresh.unwrap(), accessExpiresAt });
    if (rotated.isErr()) return rotated;
    const saved = await this.deps.unitOfWork.run(() => connections.save(connection));
    if (saved.isErr()) return 'RACED';
    return Ok(this.accessOf(connection, refreshed.accessToken));
  }

  private accessOf(connection: LinearConnection, accessToken: string): LinearAccess {
    return { accessToken, appActorId: connection.appActorId, workspaceId: connection.workspace.id };
  }
}
