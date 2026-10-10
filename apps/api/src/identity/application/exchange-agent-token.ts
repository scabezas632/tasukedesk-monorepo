import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError, RateLimitedError } from '../domain/identity.errors.js';
import { admitAgentIdentity, releasingOnFailure } from './admit-agent-identity.js';
import type { AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { AgentTokenIssuer, ExternalTokenVerifier, IssuedAgentToken } from './ports/agent-tokens.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';

export interface ExchangeAgentTokenCommand {
  /** The tenant the request was resolved to (ADR-0030); in single mode the default one. */
  readonly tenantId: TenantId;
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
    private readonly logger?: AppLogger,
  ) {}

  async execute(command: ExchangeAgentTokenCommand): Promise<Result<IssuedAgentToken, ExchangeAgentTokenError>> {
    const { verifier, issuer } = this;
    if (verifier === undefined || issuer === undefined) return Err(new TokenExchangeDisabledError());
    const admitted = await admitAgentIdentity(verifier, this.agents, this.identityLimiter, command.subjectToken, this.logger);
    if (admitted.isErr()) return admitted;
    const admittedAgent = admitted.unwrap();
    const { agentId, tenantAdmin, memberships, provider } = admittedAgent;
    // The actor of the event is the agent that was let in (only its id is kept: roles and teams are not what is audited, and the teams are not asked for here).
    const ctx = this.contexts.create({ actor: { type: 'AGENT', tenantId: command.tenantId, agentId, tenantAdmin, memberships: [...memberships], teamIds: [] } });
    // Signing writes nothing: a failure of it is not the token's, so it is given back and the same token can be presented again.
    const issued = await releasingOnFailure<IssuedAgentToken, ExchangeAgentTokenError>(admittedAgent, async () => Ok(await issuer.issue(agentId, command.tenantId)));
    if (issued.isErr()) return issued;
    // The audit row is a write. If it fails without an answer it may exist, so the token stays burned (the same token must not be accepted twice); the access token was never handed out.
    await this.events.record([eventOf(TOKEN_EXCHANGED, { type: 'Agent', id: agentId, productId: null }, { agentId, provider }, ctx)]);
    return issued;
  }
}
