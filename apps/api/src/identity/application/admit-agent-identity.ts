import type { AppLogger } from '../../shared/application/app-logger.js';
import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError, RateLimitedError } from '../domain/identity.errors.js';
import type { IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { ActiveAgentAccess, AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { ExternalTokenVerifier, TrustedProvider } from './ports/agent-tokens.js';
import { ProviderKind, ProviderManagement } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProvider } from '../domain/agent-identity-provider.js';
import type { AgentIdentityProviderRepository } from '../domain/agent-identity-provider.repository.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { identityBudgetKey } from './identity-budget.js';

export interface AdmittedAgent extends ActiveAgentAccess {
  readonly provider: string;
  /** Opaque, possibly personal: never logged, never recorded. */
  readonly subject: string;
  /**
   * Gives the single-use claim of the provider token back (see `ExternalIdentity.release`). Never throws: when the claim cannot be given back (the store did not answer) it is logged
   * (`token_claim_release_failed`, with the provider) and the token simply stays burned, which is the safe side. Call it, through `releasingOnFailure`, when a step after the admission
   * fails for certain BEFORE anything was written; never after a write that may have happened.
   */
  readonly release: () => Promise<void>;
  /**
   * ADR-0102 §3.2, §2.7: what the sign-in says of the person, set only when the provider is one the organization trusts with it (never a personal Google account):
   * the `name` claim, synced into the display name once the session is open, and the `picture` claim, kept on the session. Never logged, never in an event.
   */
  readonly profile?: SignInProfile;
}

/** The claims of a trusted sign-in about the person, as they came: the opener validates them and never refuses a sign-in for them. */
export interface SignInProfile {
  readonly name?: string | undefined;
  readonly pictureUrl?: string | undefined;
}

/** What signing an agent in needs (ADR-0016, ADR-0040, ADR-0046): shared by the token exchange and the opening of a panel session. */
export interface AgentAdmission {
  readonly verifier: ExternalTokenVerifier;
  /** The providers of the organization of the work in progress: only the enabled ones may vouch for a token. */
  readonly providers: Pick<AgentIdentityProviderRepository, 'findEnabledOf'>;
  readonly agents: AgentByIdentityQuery;
  /** The budget of each verified identity. Its keys are never logged or recorded: the subject is opaque and possibly personal. */
  readonly identityLimiter: RateLimiter;
  readonly logger?: AppLogger | undefined;
}

/**
 * What the verification needs of a provider (ADR-0046 §7, §9): an organization's own provider is fetched with the strict rules, the installation's with its own. Only a
 * BRIDGE vouches for a token handed to the exchange or the session opening: an ID token of an OIDC provider signs nobody in there (`undefined`), because it is bound to a
 * sign-in attempt (its nonce) that only the authorization code flow checks (§3, §5).
 */
export function trustedProviderOf(provider: AgentIdentityProvider): TrustedProvider | undefined {
  const { settings } = provider;
  if (settings.kind !== ProviderKind.BRIDGE) return undefined;
  return {
    slug: provider.slug,
    issuer: settings.issuer,
    jwksUri: settings.jwksUri,
    audience: provider.audience(),
    requireJti: settings.requireJti,
    maxTokenAgeSeconds: settings.maxTokenAgeSeconds,
    fetchPolicy: provider.managedBy === ProviderManagement.ENVIRONMENT ? 'INSTALLATION' : 'STRICT',
  };
}

/**
 * The login step the token exchange and the opening of a session share (ADR-0016, ADR-0040, ADR-0046): the organization of the sign-in is already known (`tenantId`, stamped
 * on the request, never inferred from the token); its ENABLED providers are read and the token must come from one of them (an organization without any gets the same
 * generic error as a bad token, §14). The verified identity then spends its budget (the caller is a server that logs every agent in, so the budget is the identity's,
 * not the address's; keyed by organization, provider and subject with `identityBudgetKey`, §6) and an ACTIVE agent of the organization must hold the identity. Unknown and inactive agents answer
 * the same error as a bad token.
 */
export async function admitAgentIdentity(
  admission: AgentAdmission,
  tenantId: TenantId,
  subjectToken: string,
): Promise<Result<AdmittedAgent, AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError>> {
  const { verifier, providers, agents, identityLimiter, logger } = admission;
  // Read for the tenant of the command, the one that also keys the budget below: a store whose work runs in another tenant fails closed (F28).
  const enabled = (await providers.findEnabledOf(tenantId)).map(trustedProviderOf).filter((provider) => provider !== undefined);
  const verified = await verifier.verify(subjectToken, enabled);
  if (verified.isErr()) return verified;
  const { provider, subject, name, release: giveBack } = verified.unwrap();
  const release = async (): Promise<void> => {
    try {
      await giveBack?.();
    } catch {
      // The claim stays: the token is burned, never accepted twice. Said once, by a constant event and the provider (a configuration value): never the subject, the token or its jti.
      logger?.warn('token_claim_release_failed', { provider });
    }
  };
  // The token was claimed by the verification, so every way out below that is not a success gives it back: it was not spent on a login.
  try {
    const budget = await identityLimiter.consume(identityBudgetKey({ tenantId, provider, subject }));
    if (!budget.allowed) {
      await release();
      return Err(new RateLimitedError(budget.retryAfterSeconds));
    }
    const access = await agents.findActive(provider, subject);
    if (access.isNone()) {
      await release();
      return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE', provider));
    }
    // Only a bridge vouches for a token here (`trustedProviderOf`), and a bridge manages the display name (ADR-0102 §3.2); it has no picture to offer (§2.7).
    return Ok({ ...access.unwrap(), provider, subject, release, ...(name === undefined ? {} : { profile: { name } }) });
  } catch (error) {
    await release();
    throw error;
  }
}

/**
 * Runs the steps of a login that come after `admitAgentIdentity` and BEFORE its first write, and gives the provider token back when they fail, whether they answer an error or throw,
 * so the retry of the same token is not told it was replayed. A step that succeeded keeps the token burned. Never put a write inside: a write that failed without an answer may have
 * happened, and giving the token back then would let the same token log in twice (the caller keeps the token burned for those, and releases only on a refusal it knows wrote nothing).
 */
export async function releasingOnFailure<T, E>(admitted: AdmittedAgent, steps: () => Promise<Result<T, E>>): Promise<Result<T, E>> {
  let outcome: Result<T, E>;
  try {
    outcome = await steps();
  } catch (error) {
    await admitted.release();
    throw error;
  }
  if (outcome.isErr()) await admitted.release();
  return outcome;
}
