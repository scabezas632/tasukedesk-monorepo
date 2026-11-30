import { InsufficientRoleError } from '../../identity/domain/identity.errors.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { SecretSealer } from '../../shared/application/secret-sealer.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { isTenantAdmin } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { LinearConnection } from '../domain/linear-connection.js';
import type { LinearConnectionStatus, LinearWorkspace } from '../domain/linear-connection.js';
import type { LinearConnectionRepository } from '../domain/linear-connection.repository.js';
import { LinearConnectionFailedError, LinearNotConfiguredError, LinearUnavailableError, LinearUnexpectedResponseError, LinearWorkspaceTakenError } from '../domain/linear.errors.js';
import { linearAccessTokenContext, linearRefreshTokenContext, linearVerifierContext } from './linear-token-contexts.js';
import type { LinearConnectionAttemptStore, LinearConnectionSecrets } from './ports/linear-connection-attempts.js';
import type { LinearAuthorizer } from './ports/linear-oauth.js';
import type { LinearWorkspaceTenants } from './ports/linear-workspace-tenants.js';

/** How long a started connection waits for the browser to come back: the time to consent at Linear, not more. */
export const LINEAR_CONNECTION_ATTEMPT_TTL_SECONDS = 600;

/** What the panel shows of the connection: never a token, sealed or not (golden rule 10). */
export interface LinearConnectionView {
  readonly workspace: LinearWorkspace;
  readonly status: LinearConnectionStatus;
  readonly connectedAt: Date;
  readonly connectedBy: string | null;
}

export interface LinearConnectionDeps {
  readonly connections: LinearConnectionRepository;
  readonly attempts: LinearConnectionAttemptStore;
  readonly authorizer: LinearAuthorizer;
  readonly sealer: SecretSealer;
  readonly secrets: LinearConnectionSecrets;
  readonly clock: Clock;
  readonly contexts: DomainContextFactory;
  readonly unitOfWork: UnitOfWork;
  readonly logger: AppLogger;
  /** ADR-0124 §7: which organization each workspace's webhooks belong to, written with the connection. */
  readonly workspaces: LinearWorkspaceTenants;
}

/**
 * ADR-0124 §1: the connection belongs to the organization, so only its administrator (TENANT_ADMIN) starts, finishes, reads and removes it, as with the
 * organization's default mailbox and its Zendesk connection. Roles come from Tasuke, never from a token; the guard only authenticates (golden rule 9).
 */
const allowed = (actor: ActorRef): Result<void, InsufficientRoleError> => (isTenantAdmin(actor) ? Ok(undefined) : Err(new InsufficientRoleError('TENANT_ADMIN')));

const viewOf = (connection: LinearConnection): LinearConnectionView => {
  const { workspace, status, connectedAt, connectedBy } = connection.toSnapshot();
  return { workspace, status, connectedAt, connectedBy };
};

/** Both tokens of a stored connection in plain text, for their revocation only; a token that does not open (a master key retired) is left out. */
async function openedTokens(sealer: SecretSealer, connection: LinearConnection, ctx: DomainContext): Promise<{ readonly refreshToken?: string; readonly accessToken?: string }> {
  const { tokens } = connection;
  const [refreshToken, accessToken] = await Promise.all([
    sealer.unseal(tokens.refreshToken, linearRefreshTokenContext(ctx.tenantId)).catch(() => undefined),
    sealer.unseal(tokens.accessToken, linearAccessTokenContext(ctx.tenantId)).catch(() => undefined),
  ]);
  return { ...(refreshToken === undefined ? {} : { refreshToken }), ...(accessToken === undefined ? {} : { accessToken }) };
}

/** Revokes what it is given, refresh token first (best effort); true only when Linear forgot every one of them. */
async function revokeAll(authorizer: LinearAuthorizer, tokens: { readonly refreshToken?: string | undefined; readonly accessToken?: string | undefined }): Promise<boolean> {
  const refresh = tokens.refreshToken === undefined ? false : await authorizer.revoke(tokens.refreshToken, 'refresh_token');
  const access = tokens.accessToken === undefined ? false : await authorizer.revoke(tokens.accessToken, 'access_token');
  return refresh && access;
}

/**
 * Starts connecting the organization's Linear workspace (ADR-0124 §1): the administrator is sent to Linear's consent screen with `actor=app` (Tasuke's changes
 * appear as the app's). A fresh `state` and a PKCE verifier (S256) are bound to a single-use attempt of this agent, kept ten minutes; the verifier is sealed.
 * Linear comes back to the panel's callback page.
 */
export class StartLinearConnection {
  constructor(private readonly deps: LinearConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef }): Promise<Result<{ readonly authorizationUrl: string; readonly expiresAt: Date }, InsufficientRoleError | LinearNotConfiguredError | SecretSealingNotConfiguredError>> {
    const { authorizer, secrets, sealer, attempts, clock } = this.deps;
    const permitted = allowed(command.actor);
    if (permitted.isErr()) return permitted;
    if (!authorizer.configured || command.actor.type !== 'AGENT') return Err(new LinearNotConfiguredError());
    const [state, verifier] = [secrets.random(), secrets.random()];
    const stateHash = secrets.digestOf(state);
    const sealed = await sealer.seal(verifier, linearVerifierContext(stateHash));
    if (sealed.isErr()) return sealed;
    const now = clock.now();
    const expiresAt = new Date(now.getTime() + LINEAR_CONNECTION_ATTEMPT_TTL_SECONDS * 1000);
    await attempts.save({ stateHash, agentId: command.actor.agentId, codeVerifier: sealed.unwrap(), createdAt: now, expiresAt });
    return Ok({ authorizationUrl: authorizer.authorizationUrl({ state, codeChallenge: secrets.challengeOf(verifier) }), expiresAt });
  }
}

export type CompleteLinearConnectionError =
  | InsufficientRoleError
  | LinearNotConfiguredError
  | LinearConnectionFailedError
  | LinearUnavailableError
  | LinearUnexpectedResponseError
  | SecretSealingNotConfiguredError
  | LinearWorkspaceTakenError
  | ConcurrencyError;

/**
 * Finishes connecting the workspace: the browser came back to the panel with `state` and `code`.
 * 1. The attempt of `state` is consumed (once; unknown, expired or started by another agent: refused).
 * 2. The code is redeemed with the PKCE verifier; the grant must carry a refresh token.
 * 3. `viewer` and `organization` are read with the fresh access token: the app actor and the workspace.
 * 4. Both tokens are sealed for the organization (never returned, never logged), and the connection REPLACES any previous one in one unit of work (deleted
 *    with `linear.disconnected` REPLACED). The previous tokens are revoked after the commit, best effort, unless they are of the same workspace: revoking
 *    them could revoke the fresh grant of the same app (unverified at Linear, so not risked).
 * 5. The same unit of work records the workspace for the organization (`LinearWorkspaceTenants`, ADR-0124 §7) and forgets a replaced one, so a webhook
 *    finds its organization exactly while the connection exists. A workspace another organization is connected to is refused (`LINEAR_WORKSPACE_TAKEN`).
 * A fresh grant Tasuke does not keep is revoked at once, except one refused for a workspace another organization holds: it is the same app in the same
 * workspace, so revoking it could revoke that organization's grant.
 */
export class CompleteLinearConnection {
  constructor(private readonly deps: LinearConnectionDeps) {}

  async execute(command: { readonly actor: ActorRef; readonly state: string; readonly code: string }): Promise<Result<LinearConnectionView, CompleteLinearConnectionError>> {
    const { attempts, secrets, sealer, authorizer, clock, connections } = this.deps;
    const permitted = allowed(command.actor);
    if (permitted.isErr()) return permitted;
    if (!authorizer.configured || command.actor.type !== 'AGENT') return Err(new LinearNotConfiguredError());
    // Only the agent who started the attempt consumes it: anybody else holding the state burns nothing.
    const consumed = await attempts.consume(secrets.digestOf(command.state), command.actor.agentId, clock.now());
    if (consumed.isNone()) return this.failed(new LinearConnectionFailedError('UNKNOWN_ATTEMPT'));
    const attempt = consumed.unwrap();

    const codeVerifier = await sealer.unseal(attempt.codeVerifier, linearVerifierContext(attempt.stateHash));
    const exchanged = await authorizer.exchange({ code: command.code, codeVerifier }, clock.now());
    if (exchanged.kind === 'UNAVAILABLE') return this.failed(new LinearUnavailableError(exchanged.retryAt));
    if (exchanged.kind === 'REJECTED') return this.failed(new LinearConnectionFailedError('CODE_REJECTED'));
    const { accessToken, refreshToken, expiresInSeconds } = exchanged;
    if (refreshToken === null) {
      await authorizer.revoke(accessToken, 'access_token');
      return this.failed(new LinearConnectionFailedError('NO_REFRESH_TOKEN'));
    }

    // The fresh grant stays at Linear: kept by Tasuke (committed), or refused for a workspace another organization holds (revoking it could revoke
    // that organization's grant: same app, same workspace). Any other exit revokes it.
    let grantMustStay = false;
    try {
      const read = await authorizer.readWorkspace(accessToken, clock.now());
      if (read.kind === 'UNAVAILABLE') return this.failed(new LinearUnavailableError(read.retryAt));
      if (read.kind === 'REJECTED') return this.failed(new LinearConnectionFailedError('WORKSPACE_UNREADABLE'));
      if (read.kind === 'UNEXPECTED') return this.failed(new LinearUnexpectedResponseError());
      const ctx = this.deps.contexts.create({ actor: command.actor });
      const sealedRefresh = await sealer.seal(refreshToken, linearRefreshTokenContext(ctx.tenantId));
      if (sealedRefresh.isErr()) return this.failed(sealedRefresh.unwrapErr());
      const sealedAccess = await sealer.seal(accessToken, linearAccessTokenContext(ctx.tenantId));
      if (sealedAccess.isErr()) return this.failed(sealedAccess.unwrapErr());
      const tokens = { accessToken: sealedAccess.unwrap(), refreshToken: sealedRefresh.unwrap(), accessExpiresAt: new Date(ctx.now.getTime() + expiresInSeconds * 1000) };
      const created = LinearConnection.connect({ workspace: read.workspace, appActorId: read.appActorId, tokens }, ctx);
      if (created.isErr()) return this.failed(created.unwrapErr());
      const connection = created.unwrap();
      // A pre-check only, to refuse before anything is written or a previous token opened; `record` below decides again inside the unit of work.
      const owner = await this.deps.workspaces.tenantOf(connection.workspace.id);
      if (owner.isSome() && owner.unwrap() !== ctx.tenantId) {
        grantMustStay = true;
        return this.failed(new LinearWorkspaceTakenError());
      }

      const found = await connections.find();
      const previous = found.isSome() ? found.unwrap() : undefined;
      // Opened before the commit: a previous token that does not open still lets the connection be replaced; only its revocation is lost.
      const previousTokens = previous === undefined ? undefined : await openedTokens(sealer, previous, ctx);
      const committed = await this.deps.unitOfWork.run(async (): Promise<Result<void, CompleteLinearConnectionError>> => {
        if (previous !== undefined) {
          previous.disconnect('REPLACED', ctx);
          const deleted = await connections.delete(previous);
          if (deleted.isErr()) return deleted;
          if (previous.workspace.id !== connection.workspace.id) await this.deps.workspaces.forget(previous.workspace.id);
        }
        const saved = await connections.save(connection);
        if (saved.isErr()) return saved;
        // Last: a workspace another organization recorded since the check rolls the whole connection back.
        return (await this.deps.workspaces.record(connection.workspace.id)) === 'TAKEN' ? Err(new LinearWorkspaceTakenError()) : Ok(undefined);
      });
      if (committed.isErr()) {
        const error = committed.unwrapErr();
        if (error instanceof LinearWorkspaceTakenError) grantMustStay = true;
        return this.failed(error);
      }
      grantMustStay = true;

      if (previous !== undefined && previousTokens !== undefined && previous.workspace.id !== connection.workspace.id) {
        if (!(await revokeAll(authorizer, previousTokens))) this.deps.logger.warn('linear_grant_not_revoked', { connectionId: previous.id });
      }
      return Ok(viewOf(connection));
    } finally {
      if (!grantMustStay) await revokeAll(authorizer, { refreshToken, accessToken });
    }
  }

  /** Logs why a connection failed (the code and the reason, never a token or a code) and answers the error. */
  private failed<E extends CompleteLinearConnectionError>(error: E): Result<never, E> {
    this.deps.logger.warn('linear_connection_failed', { code: error.code, ...(error instanceof LinearConnectionFailedError ? { reason: error.reason } : {}) });
    return Err(error);
  }
}

/**
 * The administrator disconnects the workspace: the connection is deleted with `linear.disconnected` BY_ADMIN, and its workspace forgotten (its webhooks are
 * ignored from then on, ADR-0124 §7) in the same unit of work; then both tokens are revoked at Linear, best
 * effort (a failed save keeps a working connection; a grant left at Linear is visible in the log, with ids only). Idempotent.
 */
export class DisconnectLinear {
  constructor(private readonly deps: Pick<LinearConnectionDeps, 'connections' | 'authorizer' | 'sealer' | 'contexts' | 'unitOfWork' | 'logger' | 'workspaces'>) {}

  async execute(command: { readonly actor: ActorRef; readonly correlationId?: string }): Promise<Result<void, InsufficientRoleError | ConcurrencyError>> {
    const permitted = allowed(command.actor);
    if (permitted.isErr()) return permitted;
    const found = await this.deps.connections.find();
    if (found.isNone()) return Ok(undefined);
    const connection = found.unwrap();
    const ctx = this.deps.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const tokens = await openedTokens(this.deps.sealer, connection, ctx);
    const deleted = await this.deps.unitOfWork.run(async () => {
      connection.disconnect('BY_ADMIN', ctx);
      const removed = await this.deps.connections.delete(connection);
      if (removed.isErr()) return removed;
      await this.deps.workspaces.forget(connection.workspace.id); // its webhooks are ignored from now on
      return Ok(undefined);
    });
    if (deleted.isErr()) return deleted;
    if (!(await revokeAll(this.deps.authorizer, tokens))) this.deps.logger.warn('linear_grant_not_revoked', { connectionId: connection.id });
    return Ok(undefined);
  }
}

/** The connection as the panel shows it: whether the installation can connect at all, and the connection or `null`. */
export class GetLinearConnection {
  constructor(private readonly deps: Pick<LinearConnectionDeps, 'connections' | 'authorizer'>) {}

  async execute(query: { readonly actor: ActorRef }): Promise<Result<{ readonly configured: boolean; readonly connection: LinearConnectionView | null }, InsufficientRoleError>> {
    const permitted = allowed(query.actor);
    if (permitted.isErr()) return permitted;
    const found = await this.deps.connections.find();
    return Ok({ configured: this.deps.authorizer.configured, connection: found.isSome() ? viewOf(found.unwrap()) : null });
  }
}
