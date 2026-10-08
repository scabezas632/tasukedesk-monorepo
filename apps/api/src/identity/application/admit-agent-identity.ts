import type { AppLogger } from '../../shared/application/app-logger.js';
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
   * Gives the single-use claim of the provider token back (see `ExternalIdentity.release`). Never throws: when the claim cannot be given back (the store did not answer) it is logged
   * (`token_claim_release_failed`, with the provider) and the token simply stays burned, which is the safe side. Call it, through `releasingOnFailure`, when a step after the admission
   * fails for certain BEFORE anything was written; never after a write that may have happened.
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
  logger?: AppLogger,
): Promise<Result<AdmittedAgent, AuthenticationFailedError | IdentityProviderUnavailableError | RateLimitedError>> {
  const verified = await verifier.verify(subjectToken);
  if (verified.isErr()) return verified;
  const { provider, subject, release: giveBack } = verified.unwrap();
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
