import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { SecretSealingNotConfiguredError } from '../../shared/domain/secret-sealing.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import { IdentityLinkRefusedError } from '../domain/agent-profile.errors.js';
import type { SelfOnlyOperationError } from '../domain/agent-profile.errors.js';
import { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import { isPersonalAccessTokenActor } from '../../shared/kernel/actor-ref.js';
import { AuthenticationFailedError, RateLimitedError, SetupCodeRefusedError, SignInMustRestartError } from '../domain/identity.errors.js';
import type { TokenExchangeDisabledError } from '../domain/identity.errors.js';
import type { AgentProfilePolicy } from './agent-profile.policy.js';
import { verifiedCodeFlowIdentity } from './complete-oidc-sign-in.js';
import type { CodeFlowVerification } from './complete-oidc-sign-in.js';
import { identityBudgetKey } from './identity-budget.js';
import type { LinkOwnIdentity, LinkOwnIdentityError } from './link-own-identity.js';
import type { SignInAttemptStore } from './ports/oidc-sign-in.js';
import type { StartedOidcSignIn, StartOidcSignIn } from './start-oidc-sign-in.js';

const sameAgent = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

export interface StartOwnIdentityLinkCommand {
  readonly actor: ActorRef;
  /** The slug of another usable code-flow provider of the organization. */
  readonly provider: string;
  /** One of its registered redirect URIs, exactly (the panel's link callback). */
  readonly redirectUri: string;
  /** F82, hosted mode: the organization's panel origin, the only one the redirect URI may have. */
  readonly redirectOrigin?: string;
}

export type StartOwnIdentityLinkError = SelfOnlyOperationError | PersonalAccessTokenNotAllowedError | IdentityLinkRefusedError | TokenExchangeDisabledError | SecretSealingNotConfiguredError | ConcurrencyError;

/**
 * ADR-0102 §4.4: the agent starts linking an identity of another provider of its organization: the code flow of ADR-0046 §3, with the account chooser, bound to the
 * agent of the session (only that agent's return completes it). The policy answers first (golden rule 9). A provider that cannot be used, or a redirect URI it did
 * not register, is `IdentityLinkRefusedError` (the reason only in the log).
 */
export class StartOwnIdentityLink {
  constructor(
    private readonly policy: AgentProfilePolicy,
    private readonly start: Pick<StartOidcSignIn, 'execute'>,
  ) {}

  async execute(command: StartOwnIdentityLinkCommand): Promise<Result<StartedOidcSignIn, StartOwnIdentityLinkError>> {
    const { actor } = command;
    const agentId = actor.type === 'AGENT' ? actor.agentId : '';
    const allowed = this.policy.ownIdentities(actor, agentId);
    if (allowed.isErr()) return allowed;
    const started = await this.start.execute({
      tenantId: actor.tenantId,
      provider: command.provider,
      redirectUri: command.redirectUri,
      ...(command.redirectOrigin === undefined ? {} : { redirectOrigin: command.redirectOrigin }),
      selectAccount: true,
      linkAgentId: agentId,
    });
    if (started.isErr()) {
      const error = started.unwrapErr();
      if (error instanceof AuthenticationFailedError || error instanceof SetupCodeRefusedError) return Err(new IdentityLinkRefusedError(error instanceof AuthenticationFailedError ? error.reason : error.code));
      return Err(error);
    }
    return Ok(started.unwrap());
  }
}

export interface CompleteOwnIdentityLinkCommand {
  readonly actor: ActorRef;
  /** As the provider sent it back. Never logged. */
  readonly state: string;
  /** Never logged. */
  readonly code: string;
}

export type CompleteOwnIdentityLinkError = PersonalAccessTokenNotAllowedError | IdentityLinkRefusedError | SignInMustRestartError | RateLimitedError | LinkOwnIdentityError;

export interface CompleteOwnIdentityLinkDeps extends CodeFlowVerification {
  readonly attempts: SignInAttemptStore;
  readonly providers: Pick<AgentIdentityProviderRepository, 'findById'>;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The budget of each verified identity (organization, provider, subject) that its sign-ins spend: a link spends the same one. */
  readonly identityLimiter: RateLimiter;
}

/**
 * ADR-0102 §4.4: the return of a link. The attempt is consumed (once) and must be a link started by THIS agent in THIS organization; the provider must still be
 * usable and the redirect URI registered; the code is redeemed and the ID token verified as at sign-in, and the verified identity spends its budget as a sign-in
 * would (429 `RATE_LIMITED` once spent). It is then linked by `LinkOwnIdentity`
 * (an identity another agent holds is 409 `IDENTITY_ALREADY_LINKED`). No session is opened and nothing is logged of the person: refusals log a constant reason and
 * the provider's slug only.
 */
export class CompleteOwnIdentityLink {
  constructor(
    private readonly deps: CompleteOwnIdentityLinkDeps,
    private readonly link: Pick<LinkOwnIdentity, 'execute'>,
  ) {}

  async execute(command: CompleteOwnIdentityLinkCommand): Promise<Result<void, CompleteOwnIdentityLinkError>> {
    const { actor } = command;
    if (isPersonalAccessTokenActor(actor)) return Err(new PersonalAccessTokenNotAllowedError()); // ADR-0131 §5: before the attempt is consumed
    const { attempts, providers, secrets, clock } = this.deps;
    const consumed = await attempts.consume(secrets.digestOf(command.state), clock.now());
    if (consumed.isNone()) return this.refuse('UNKNOWN_SIGN_IN_ATTEMPT');
    const attempt = consumed.unwrap();
    // ADR-0103 §2: an attempt of an MCP authorization never completes a link, whatever else it carries.
    const mine = actor.type === 'AGENT' && attempt.linkAgentId !== undefined && attempt.mcpAuthorization === undefined && attempt.tenantId === actor.tenantId && sameAgent(attempt.linkAgentId, actor.agentId);
    if (!mine) return this.refuse('UNKNOWN_SIGN_IN_ATTEMPT');
    const found = await providers.findById(attempt.providerId);
    const provider = found.isSome() && found.unwrap().isUsable() ? found.unwrap() : undefined;
    const settings = provider?.oidc();
    if (provider === undefined || settings === undefined) return this.refuse('PROVIDER_DISABLED');
    if (!settings.redirectUris.includes(attempt.redirectUri)) return this.refuse('REDIRECT_URI_NOT_ALLOWED', provider.slug);
    const verified = await verifiedCodeFlowIdentity(this.deps, attempt, provider, settings, command.code);
    if (verified.isErr()) {
      const error = verified.unwrapErr();
      return error instanceof SignInMustRestartError ? Err(error) : this.refuse(error.reason, provider.slug);
    }
    const { subject } = verified.unwrap();
    const budget = await this.deps.identityLimiter.consume(identityBudgetKey({ tenantId: attempt.tenantId, provider: provider.slug, subject }));
    if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
    return this.link.execute({ actor, agentId: actor.type === 'AGENT' ? actor.agentId : '', identity: { provider: provider.slug, subject } });
  }

  private refuse(reason: string, provider?: string): Result<never, IdentityLinkRefusedError> {
    this.deps.logger.warn('own_identity_link_refused', { reason, ...(provider === undefined ? {} : { provider }) });
    return Err(new IdentityLinkRefusedError(reason));
  }
}
