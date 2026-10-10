import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError } from '../domain/identity.errors.js';
import { admitAgentIdentity } from './admit-agent-identity.js';
import type { AgentAdmission } from './admit-agent-identity.js';
import { AgentSessionOpener } from './agent-session-opener.js';
import type { OpenedAgentSession } from './agent-session-opener.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { AgentSessionPolicy } from '../domain/agent-session.js';
import type { AgentSessionRepository } from '../domain/agent-session.repository.js';
import type { AgentTokenIssuer } from './ports/agent-tokens.js';
import type { SessionTokens } from './ports/session-tokens.js';

export type { OpenedAgentSession } from './agent-session-opener.js';

export interface OpenAgentSessionCommand {
  /** The tenant the request was resolved to (ADR-0030); in single mode the default one. */
  readonly tenantId: TenantId;
  /** A token of a configured agent identity provider. Never logged, never recorded. */
  readonly subjectToken: string;
}

export type OpenAgentSessionError = AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError | TokenExchangeDisabledError | ConcurrencyError;

/**
 * ADR-0040: the server-side session of the panel BFF. It admits the agent like the token exchange does (the same verifier, the same budget of the verified identity, an ACTIVE agent that
 * holds the identity) and, besides the access token, opens a session and answers a refresh token that the BFF keeps in its encrypted session (`AgentSessionOpener`).
 */
export class OpenAgentSession {
  private readonly opener: AgentSessionOpener;

  constructor(
    /** The same admission as the token exchange's: the same verifier, the providers of the organization and the budget of the verified identity. */
    private readonly admission: AgentAdmission,
    issuer: AgentTokenIssuer | undefined,
    sessions: AgentSessionRepository,
    tokens: SessionTokens,
    contexts: DomainContextFactory,
    policy: AgentSessionPolicy,
  ) {
    this.opener = new AgentSessionOpener(issuer, sessions, tokens, contexts, policy);
  }

  async execute(command: OpenAgentSessionCommand): Promise<Result<OpenedAgentSession, OpenAgentSessionError>> {
    if (!this.opener.enabled) return Err(new TokenExchangeDisabledError());
    const admitted = await admitAgentIdentity(this.admission, command.tenantId, command.subjectToken);
    if (admitted.isErr()) return admitted;
    return this.opener.open(admitted.unwrap(), command.tenantId);
  }
}
