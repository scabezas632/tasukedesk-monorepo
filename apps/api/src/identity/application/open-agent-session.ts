import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AgentSession } from '../domain/agent-session.js';
import type { AgentSessionPolicy } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import { AuthenticationFailedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { IdentityProviderUnavailableError, RateLimitedError } from '../domain/identity.errors.js';
import { admitAgentIdentity, releasingOnFailure } from './admit-agent-identity.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier } from './ports/agent-tokens.js';
import type { SessionTokens } from './ports/session-tokens.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

export interface OpenAgentSessionCommand {
  /** The tenant the request was resolved to (ADR-0030); in single mode the default one. */
  readonly tenantId: TenantId;
  /** A token of a configured agent identity provider. Never logged, never recorded. */
  readonly subjectToken: string;
}

export interface OpenedAgentSession {
  readonly accessToken: string;
  /** Seconds until the access token expires. */
  readonly expiresIn: number;
  /** Shown once. Never logged, never recorded: the session keeps its hash. */
  readonly refreshToken: string;
  /** The latest the session can last, whatever the refreshes: the access token of the last refresh may outlive it by its own lifetime. */
  readonly sessionExpiresAt: Date;
}

export type OpenAgentSessionError = AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError | TokenExchangeDisabledError | ConcurrencyError;

/**
 * ADR-0040: the server-side session of the panel BFF. It admits the agent like the token exchange does (the same verifier, the same budget of the verified identity, an ACTIVE agent that
 * holds the identity) and, besides the access token, opens a session and answers a refresh token that the BFF keeps in its encrypted session. The access token is issued FIRST and the
 * session saved after, so a token is never handed out for a session that was not stored; the session's own event (`agent-session-started`, ids and the provider) is saved with it.
 */
export class OpenAgentSession {
  constructor(
    private readonly verifier: ExternalTokenVerifier | undefined,
    private readonly agents: AgentByIdentityQuery,
    private readonly issuer: AgentTokenIssuer | undefined,
    private readonly sessions: AgentSessionRepository,
    private readonly tokens: SessionTokens,
    private readonly contexts: DomainContextFactory,
    /** The budget of each verified identity, shared with the token exchange. Its keys are never logged or recorded. */
    private readonly identityLimiter: RateLimiter,
    private readonly policy: AgentSessionPolicy,
    private readonly logger?: AppLogger,
  ) {}

  async execute(command: OpenAgentSessionCommand): Promise<Result<OpenedAgentSession, OpenAgentSessionError>> {
    const { verifier, issuer } = this;
    if (verifier === undefined || issuer === undefined) return Err(new TokenExchangeDisabledError());
    const admitted = await admitAgentIdentity(verifier, this.agents, this.identityLimiter, command.subjectToken, this.logger);
    if (admitted.isErr()) return admitted;
    const admittedAgent = admitted.unwrap();
    const { agentId, tenantAdmin, memberships, provider, subject } = admittedAgent;
    const ctx = this.contexts.create({ actor: { type: 'AGENT', tenantId: command.tenantId, agentId, tenantAdmin, memberships: [...memberships], teamIds: [] } });
    // Until the session is written, a failure is not the token's: it is given back, so the same token can be presented again (the refusal below is the safety net of a login that did not happen).
    const prepared = await releasingOnFailure<{ session: AgentSession; access: Awaited<ReturnType<AgentTokenIssuer['issue']>>; refreshToken: string }, OpenAgentSessionError>(admittedAgent, async () => {
      const refresh = this.tokens.generate();
      // What was checked above is valid by construction (a uuid from the store, a configured provider slug, a verified non-empty subject, a SHA-256 digest of our own token), so this
      // refusal is a safety net: an identity the session cannot be made of is a refusal of this login (the same one a token with unusable claims gets), never an exception (a 500).
      const opened = AgentSession.open({ agentId, provider, subject, tokenHash: refresh.hash }, this.policy, ctx);
      if (opened.isErr()) return Err(new AuthenticationFailedError('INVALID_CLAIMS', provider));
      return Ok({ session: opened.unwrap(), access: await issuer.issue(agentId, command.tenantId), refreshToken: refresh.plaintext });
    });
    if (prepared.isErr()) return prepared;
    const { session, access, refreshToken } = prepared.unwrap();
    // The write. A refusal (`Err`) wrote nothing, so the token goes back. A write that FAILED WITHOUT AN ANSWER (it throws) may have been committed: the token stays burned, so that the same
    // token cannot open a second session; the agent signs in again with a fresh token from the provider.
    const saved = await this.sessions.save(session);
    if (saved.isErr()) {
      await admittedAgent.release();
      return saved;
    }
    return Ok({ accessToken: access.accessToken, expiresIn: access.expiresIn, refreshToken, sessionExpiresAt: session.toSnapshot().absoluteExpiresAt });
  }
}
