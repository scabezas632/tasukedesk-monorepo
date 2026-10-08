import type { RateLimiter } from '../../shared/application/rate-limiter.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { AuthenticationFailedError, RateLimitedError } from '../domain/identity.errors.js';
import type { IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { ActiveAgentAccess, AgentByIdentityQuery } from './ports/agent-by-identity.query.js';
import type { ExternalTokenVerifier } from './ports/agent-tokens.js';

export interface AdmittedAgent extends ActiveAgentAccess {
  readonly provider: string;
  /** Opaque, possibly personal: never logged, never recorded. */
  readonly subject: string;
  /**
   * Gives the single-use claim of the provider token back (see `ExternalIdentity.release`). Never throws: when it cannot be done the token simply stays burned, which is the safe side.
   * Call it, through `releasingOnFailure`, when a step after the admission fails.
   */
  readonly release: () => Promise<void>;
}

/**
 * The login step the token exchange and the opening of a session share (ADR-0016, ADR-0040): the provider vouches for the token, the verified identity spends its budget (the caller is
 * a server that logs every agent in, so the budget is the identity's, not the address's) and an ACTIVE agent must hold the identity. Unknown and inactive agents answer the same
 * error as a bad token. A provider slug has no `:`, so the budget key is unambiguous.
 */
export async function admitAgentIdentity(
  verifier: ExternalTokenVerifier,
  agents: AgentByIdentityQuery,
  identityLimiter: RateLimiter,
  subjectToken: string,
): Promise<Result<AdmittedAgent, AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError>> {
  const verified = await verifier.verify(subjectToken);
  if (verified.isErr()) return verified;
  const { provider, subject, release: giveBack } = verified.unwrap();
  const release = async (): Promise<void> => {
    try {
      await giveBack?.();
    } catch {
      // The claim stays: the token is burned, never accepted twice.
    }
  };
  // The token was claimed by the verification, so every way out below that is not a success gives it back: it was not spent on a login.
  try {
    const budget = await identityLimiter.consume(`${provider}:${subject}`);
    if (!budget.allowed) {
      await release();
      return Err(new RateLimitedError(budget.retryAfterSeconds));
    }
    const access = await agents.findActive(provider, subject);
    if (access.isNone()) {
      await release();
      return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE', provider));
    }
    return Ok({ ...access.unwrap(), provider, subject, release });
  } catch (error) {
    await release();
    throw error;
  }
}

/**
 * Runs the steps of a login that come after `admitAgentIdentity` and gives the provider token back when they fail, whether they answer an error or throw, so the retry of the same token
 * is not told it was replayed. A step that succeeded keeps the token burned.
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
