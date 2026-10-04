import { createRemoteJWKSet, decodeJwt, errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../application/ports/agent-tokens.js';
import { AuthenticationFailedError } from '../domain/identity.errors.js';
import type { AuthenticationFailureReason } from '../domain/identity.errors.js';
import type { AgentIdentityProviderConfig } from './config/agent-auth.config.js';

/** Asymmetric only: `none` and the HS* family are never in the list (ADR-0016, golden rule 10). */
export const EXTERNAL_TOKEN_ALGORITHMS = ['RS256', 'ES256', 'EdDSA'];
/** Seconds of clock skew tolerated between the provider and this server for `exp` and `nbf`. */
const CLOCK_TOLERANCE_SECONDS = 5;
const MAX_SUBJECT_LENGTH = 255;

/**
 * JWKS of a provider fetched on demand: keys are cached for 10 minutes, a `kid` the cache does not know refetches
 * at most once every 30 seconds (cooldown, so unknown-kid floods cannot hammer the provider) and a fetch gives up
 * after 3 seconds. `jose` caches per resolver, so this is created once per provider, never per request.
 */
const remoteKeys = (provider: AgentIdentityProviderConfig): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(provider.jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000 });

function reasonOf(error: unknown): AuthenticationFailureReason {
  if (error instanceof errors.JWTExpired) return 'TOKEN_EXPIRED';
  if (error instanceof errors.JWTClaimValidationFailed) return 'INVALID_CLAIMS';
  if (error instanceof errors.JOSEAlgNotAllowed) return 'ALGORITHM_NOT_ALLOWED';
  if (error instanceof errors.JWSSignatureVerificationFailed) return 'BAD_SIGNATURE';
  if (error instanceof errors.JWKSNoMatchingKey) return 'UNKNOWN_KEY';
  if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) return 'MALFORMED_TOKEN';
  // Anything else comes from resolving the key (timeout, network, a JWKS that is not one): the provider's side.
  return 'KEY_UNAVAILABLE';
}

/**
 * `ExternalTokenVerifier` over `jose` (ADR-0016). Only issuers configured as agent providers are accepted, each
 * verified with its own JWKS; the audience must be the staff-only `tasuke-agent`. The rejection carries a reason
 * for the log; the caller only ever sees the generic error.
 */
export class JoseExternalTokenVerifier implements ExternalTokenVerifier {
  private readonly byIssuer: ReadonlyMap<string, { provider: AgentIdentityProviderConfig; keys: JWTVerifyGetKey }>;

  constructor(
    providers: readonly AgentIdentityProviderConfig[],
    private readonly clock: Clock,
    /** Replaced in tests with a local key set: no network. */
    keyResolver: (provider: AgentIdentityProviderConfig) => JWTVerifyGetKey = remoteKeys,
  ) {
    this.byIssuer = new Map(providers.map((provider) => [provider.issuer, { provider, keys: keyResolver(provider) }]));
  }

  async verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError>> {
    // The issuer is read BEFORE verifying only to pick the key set: nothing of it is trusted until the signature holds.
    let issuer: unknown;
    try {
      issuer = decodeJwt(token).iss;
    } catch {
      return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    }
    const entry = typeof issuer === 'string' ? this.byIssuer.get(issuer) : undefined;
    if (entry === undefined) return Err(new AuthenticationFailedError('UNKNOWN_ISSUER'));
    try {
      const { payload } = await jwtVerify(token, entry.keys, {
        issuer: entry.provider.issuer,
        audience: entry.provider.audience,
        algorithms: EXTERNAL_TOKEN_ALGORITHMS,
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp'],
        currentDate: this.clock.now(),
      });
      const subject = payload.sub;
      if (subject === undefined || subject === '' || subject.length > MAX_SUBJECT_LENGTH) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      return Ok({ provider: entry.provider.name, subject });
    } catch (error) {
      return Err(new AuthenticationFailedError(reasonOf(error)));
    }
  }
}
