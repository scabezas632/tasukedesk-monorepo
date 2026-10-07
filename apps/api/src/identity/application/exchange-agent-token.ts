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
export const TOKEN_EXCHANGE_REJECTED = 'identity.token-exchange-rejected';
/** The `SYSTEM` actor of a refusal: there is no agent to name. */
export const TOKEN_EXCHANGE_ACTOR_REASON = 'token-exchange';

/**
 * ADR-0016: turns a verified external identity into a Tasuke agent token. The identity must be linked to an ACTIVE `Agent` (no auto-provisioning). Unknown and inactive agents
 * answer the same error as a bad token. `undefined` verifier or issuer means the deployment configured no agent identity provider or signing key.
 *
 * Audit (ADR-0021; "Audit records the agent"): an exchange changes no aggregate, so it records its own events, with ids and facts only: `token-exchanged` (the agent and the
 * provider, by the agent as the actor) when an active agent is let in, and `token-exchange-rejected` (the provider and a closed reason, by the system) when the provider vouched
 * for an identity that no active agent holds. A credential that did not verify proves nobody and is not audited: a row per attempt would let anyone grow a store that is never
 * purged, so it is logged with a constant reason and rate limited at the door. The event is recorded BEFORE the token is issued and a failure to record it propagates: a token
 * nobody recorded is never handed out (the store that holds the agents holds the outbox, so it is the same outage). Neither the token nor the subject is ever in an event.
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
    if (access.isNone()) {
      const ctx = this.contexts.create({ actor: { type: 'SYSTEM', reason: TOKEN_EXCHANGE_ACTOR_REASON } });
      await this.events.record([eventOf(TOKEN_EXCHANGE_REJECTED, { type: 'TokenExchange', id: ctx.nextId(), productId: null }, { provider, reason: 'AGENT_UNAVAILABLE' }, ctx)]);
      return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE'));
    }
    const { agentId, platformAdmin, memberships } = access.unwrap();
    // The actor of the event is the agent that was let in (only its id is kept: roles and teams are not what is audited, and the teams are not asked for here).
    const ctx = this.contexts.create({ actor: { type: 'AGENT', agentId, platformAdmin, memberships: [...memberships], teamIds: [] } });
    await this.events.record([eventOf(TOKEN_EXCHANGED, { type: 'Agent', id: agentId, productId: null }, { agentId, provider }, ctx)]);
    return Ok(await this.issuer.issue(agentId));
  }
}
