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
  const { provider, subject } = verified.unwrap();
  const budget = await identityLimiter.consume(`${provider}:${subject}`);
  if (!budget.allowed) return Err(new RateLimitedError(budget.retryAfterSeconds));
  const access = await agents.findActive(provider, subject);
  if (access.isNone()) return Err(new AuthenticationFailedError('AGENT_UNAVAILABLE', provider));
  return Ok({ ...access.unwrap(), provider, subject });
}
