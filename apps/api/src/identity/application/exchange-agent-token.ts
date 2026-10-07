import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError, RateLimitedError, TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier, IssuedAgentToken } from './ports/agent-tokens.js';

export interface ExchangeAgentTokenCommand {
  /** A token of a configured agent identity provider. Never logged, never recorded. */
  readonly subjectToken: string;
}

export type ExchangeAgentTokenError = AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError | TokenExchangeDisabledError;

export const TOKEN_EXCHANGED = 'identity.token-exchanged';

/**
 * ADR-0016: turns a verified external identity into a Tasuke agent token. The identity must be linked to an ACTIVE `Agent` (no auto-provisioning). Unknown and inactive agents
 * answer the same error as a bad token (carrying the provider, so the log can name it). `undefined` verifier or issuer means the deployment configured no agent identity
 * provider or signing key. Each verified identity has a budget (`identityLimiter`): the caller is a server that logs every agent in from one address.
 *
 * Audit (ADR-0021; "Audit records the agent"): an exchange changes no aggregate, so it records its own event, with ids and facts only: `token-exchanged` (the agent and the
 * provider, by the agent as the actor) once an active agent was let in. The token is issued FIRST and the event recorded after, so the audit never claims a token that was
 * never issued; if recording fails the fault propagates and the token is never handed out (the store that holds the agents holds the outbox, so it is the same outage).
 * Nothing else is audited: a credential that did not verify proves nobody, and a verified identity that no active agent holds is an account of the provider, not of Tasuke, so
 * a row per attempt would let anyone grow an outbox that is never purged. Those are logged (the controller does: a constant reason, and the provider slug for the second) and
 * rate limited. Neither the token nor the subject is ever in an event.
 */
export class ExchangeAgentToken {
  constructor(
    private readonly verifier: ExternalTokenVerifier | undefined,
    private readonly agents: AgentByIdentityQuery,
    private readonly issuer: AgentTokenIssuer | undefined,
    private readonly events: EventRecorder,
    private readonly contexts: DomainContextFactory,
    /** The budget of each verified identity. Its keys are never logged or recorded: the subject is opaque and possibly personal. */
    private readonly identityLimiter: RateLimiter,
  ) {}

  async execute(command: ExchangeAgentTokenCommand): Promise<Result<IssuedAgentToken, ExchangeAgentTokenError>> {
    if (this.verifier === undefined || this.issuer === undefined) return Err(new TokenExchangeDisabledError());
    const verified = await this.verifier.verify(command.subjectToken);
    if (verified.isErr()) return verified;
    const { provider, subject } = verified.unwrap();
    // The budget is the verified identity's, not the caller's address: the caller is a server (the panel BFF) that logs every agent in. A provider slug has no `:`, so the key is unambiguous.
    const budget = await this.identityLimiter.consume(`${provider}:${subject}`);
    if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
    const access = await this.agents.findActive(provider, subject);
    if (access.isNone()) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE', provider));
    const { agentId, platformAdmin, memberships } = access.unwrap();
    // The actor of the event is the agent that was let in (only its id is kept: roles and teams are not what is audited, and the teams are not asked for here).
    const ctx = this.contexts.create({ actor: { type: 'AGENT', agentId, platformAdmin, memberships: [...memberships], teamIds: [] } });
    const issued = await this.issuer.issue(agentId);
    await this.events.record([eventOf(TOKEN_EXCHANGED, { type: 'Agent', id: agentId, productId: null }, { agentId, provider }, ctx)]);
    return Ok(issued);
  }
}
