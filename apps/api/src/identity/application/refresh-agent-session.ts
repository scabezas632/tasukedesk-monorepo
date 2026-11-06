import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { SessionRevocationReason } from '../domain/agent-session.js';
import type { AgentSession, AgentSessionPolicy } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import { AuthenticationFailedError, RateLimitedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { AgentTokenIssuer } from './ports/agent-tokens.js';
import type { SessionTokens } from './ports/session-tokens.js';
import type { OpenedAgentSession } from './open-agent-session.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

export interface RefreshAgentSessionCommand {
  /** The tenant the request was resolved to (ADR-0030); in single mode the default one. */
  readonly tenantId: TenantId;
  /** The refresh token of the session. Never logged, never recorded. */
  readonly refreshToken: string;
}

export type RefreshAgentSessionError = AuthenticationFailedError | RateLimitedError | TokenExchangeDisabledError | ConcurrencyError;

/** A refresh whose save lost the race is repeated against what the winner wrote: the second round settles it (the token is then retired a moment ago), so this is a safety net, not a loop. */
const MAX_ROUNDS = 3;

/**
 * ADR-0040: trades a refresh token for a new access token AND a new refresh token (rotation). Every failure answers the same generic error (`AuthenticationFailedError`, with a
 * reason for the log only): the caller cannot tell an unknown token from a retired, expired or revoked one.
 *
 * Order of the checks: the shape of the token (no lookup for garbage), the session of its hash, the budget of that session, then what the token is for the session
 * (`AgentSession.verdictFor`). A retired token outside the grace window revokes the whole session (theft). The token retired a moment ago, and only that one, is the retry of a refresh
 * whose answer was lost, or a slow original that finishes after its retry (R4 revised, ADR-0040, second modification): the successor of a token is derived from a server secret, so it is
 * answered with the same successor and a fresh access token, and the session does not change. A current token or that one is then checked against the agent: it must still be ACTIVE and
 * still hold the identity that opened the session, otherwise the session is revoked. The roles are those of the moment (the access token names the
 * agent only, and the guard loads the rest per request). The provider the session was opened through must still be enabled (ADR-0046 §12): a disabled, deleted or vanished
 * one revokes the session too. Expiry is a state, not an event, and a refresh is not audited: the trail has the start and the end of a session.
 */
export class RefreshAgentSession {
  constructor(
    private readonly agents: AgentByIdentityQuery,
    /** The providers of the organization of the session: the one it was opened through must still be usable (ADR-0046 §12). */
    private readonly providers: Pick<AgentIdentityProviderRepository, 'findBySlug'>,
    private readonly issuer: AgentTokenIssuer | undefined,
    private readonly sessions: AgentSessionRepository,
    private readonly tokens: SessionTokens,
    private readonly contexts: DomainContextFactory,
    /** The budget of each session, counted once its token is found. Keys are session ids: not secret, never an address. */
    private readonly sessionLimiter: RateLimiter,
    private readonly policy: AgentSessionPolicy,
  ) {}

  async execute(command: RefreshAgentSessionCommand): Promise<Result<OpenedAgentSession, RefreshAgentSessionError>> {
    if (this.issuer === undefined) return Err(new TokenExchangeDisabledError());
    const hash = this.tokens.hashOf(command.refreshToken);
    if (hash === undefined) return Err(new AuthenticationFailedError('SESSION_INVALID'));
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const found = await this.sessions.findByTokenHash(hash);
      if (found.isNone()) return Err(new AuthenticationFailedError('SESSION_INVALID'));
      const session = found.unwrap();
      if (round === 1) {
        const budget = await this.sessionLimiter.consume(session.id);
        if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
      }
      const ctx = this.contexts.create({ actor: { type: 'SYSTEM', tenantId: command.tenantId, reason: 'session-refresh' } });
      const outcome = await this.attempt(session, hash, ctx);
      if (!(outcome instanceof ConcurrencyError)) return outcome;
    }
    return Err(new ConcurrencyError('AgentSession', 'refresh'));
  }

  /** One round against one reading of the session. A `ConcurrencyError` (as a value) says the save lost: read again. */
  private async attempt(session: AgentSession, hash: string, ctx: ReturnType<DomainContextFactory['create']>): Promise<Result<OpenedAgentSession, RefreshAgentSessionError> | ConcurrencyError> {
    const verdict = session.verdictFor(hash, ctx.now);
    switch (verdict) {
      case 'UNKNOWN':
        return Err(new AuthenticationFailedError('SESSION_INVALID'));
      case 'REVOKED':
        return Err(new AuthenticationFailedError('SESSION_REVOKED'));
      case 'EXPIRED':
        return Err(new AuthenticationFailedError('SESSION_EXPIRED'));
      case 'REUSED':
        return this.revokeAndRefuse(session, SessionRevocationReason.REUSE_DETECTED, 'SESSION_REUSED', ctx);
      case 'REFRESHABLE':
      case 'ROTATED_RECENTLY':
        break;
    }
    const { provider, subject, agentId } = session.toSnapshot();
    const through = await this.providers.findBySlug(provider);
    if (through.isNone() || !through.unwrap().isUsable()) return this.revokeAndRefuse(session, SessionRevocationReason.PROVIDER_DISABLED, 'PROVIDER_DISABLED', ctx, provider);
    const access = await this.agents.findActive(provider, subject);
    if (access.isNone() || access.unwrap().agentId !== agentId) return this.revokeAndRefuse(session, SessionRevocationReason.AGENT_UNAVAILABLE, 'AGENT_UNAVAILABLE', ctx, provider);
    // The successor is DERIVED from the token that was presented (never drawn at random): the same token always yields the same successor, so repeating a refresh cannot fork the chain.
    const next = this.tokens.successorOf(session.id, hash);
    if (verdict === 'ROTATED_RECENTLY') {
      // A repetition (the answer was lost, or a slow original finishing after its retry) inside the grace window: the session already holds the successor. Nothing changes and nothing is saved.
      const confirmed = session.confirmGraceReplay(hash, next.hash, ctx.now);
      if (confirmed.isErr()) return Err(new AuthenticationFailedError('SESSION_INVALID')); // the current token is not that successor (the secret changed since): only this retry is lost
      const replayed = await (this.issuer as AgentTokenIssuer).issue(agentId, ctx.tenantId, session.id);
      return Ok({ accessToken: replayed.accessToken, expiresIn: replayed.expiresIn, refreshToken: next.plaintext, sessionExpiresAt: session.toSnapshot().absoluteExpiresAt });
    }
    const rotated = session.rotate(hash, next.hash, this.policy, ctx);
    if (rotated.isErr()) return Err(new AuthenticationFailedError('SESSION_INVALID')); // cannot happen: the verdict was REFRESHABLE a moment ago with the same clock reading
    const issued = await (this.issuer as AgentTokenIssuer).issue(agentId, ctx.tenantId, session.id); // the tenant of the request, which is the session's (ADR-0030)
    const saved = await this.sessions.save(session);
    if (saved.isErr()) return saved.unwrapErr();
    return Ok({ accessToken: issued.accessToken, expiresIn: issued.expiresIn, refreshToken: next.plaintext, sessionExpiresAt: session.toSnapshot().absoluteExpiresAt });
  }

  private async revokeAndRefuse(
    session: AgentSession,
    reason: SessionRevocationReason,
    failure: ConstructorParameters<typeof AuthenticationFailedError>[0],
    ctx: ReturnType<DomainContextFactory['create']>,
    provider?: string,
  ): Promise<Result<never, AuthenticationFailedError> | ConcurrencyError> {
    session.revoke(reason, ctx);
    const saved = await this.sessions.save(session);
    if (saved.isErr()) return saved.unwrapErr();
    return Err(new AuthenticationFailedError(failure, provider));
  }
}
