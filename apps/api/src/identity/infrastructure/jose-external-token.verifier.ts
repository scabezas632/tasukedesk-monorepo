import { createRemoteJWKSet, decodeJwt, errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../application/ports/agent-tokens.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { ProviderUnavailableReason } from '../domain/identity.errors.js';
import type { AgentIdentityProviderConfig } from './config/agent-auth.config.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason } from './jose-shared.js';

/** Asymmetric only: `none` and the HS* family are never in the list (ADR-0016, golden rule 10). Frozen: nothing widens it at runtime. */
export const EXTERNAL_TOKEN_ALGORITHMS: readonly string[] = Object.freeze(['RS256', 'ES256', 'EdDSA']);
const MAX_SUBJECT_LENGTH = 255;

/**
 * JWKS of a provider fetched on demand: keys are cached for 10 minutes, a `kid` the cache does not know refetches
 * at most once every 30 seconds (cooldown, so unknown-kid floods cannot hammer the provider) and a fetch gives up
 * after 3 seconds. `jose` caches per resolver, so this is created once per provider, never per request.
 */
const remoteKeys = (provider: AgentIdentityProviderConfig): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(provider.jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000 });

/** What the platform `fetch` throws for a refused connection, a DNS or a TLS failure: a `TypeError` with exactly this message (the real cause hangs off `cause`). */
const isFetchFailure = (error: unknown): boolean => error instanceof TypeError && error.message === 'fetch failed';

/** `jose` has no dedicated class for a non-200 or non-JSON key set answer: a bare `JOSEError` with these two messages. */
const KEY_SET_ANSWER_MESSAGE = /^(Expected 200 OK from|Failed to parse) the JSON Web Key Set HTTP response/;
const isBadKeySetAnswer = (error: unknown): boolean =>
  error instanceof errors.JOSEError && error.code === 'ERR_JOSE_GENERIC' && KEY_SET_ANSWER_MESSAGE.test(error.message);

/**
 * Why the provider's key set could not be used, or `undefined` when the error is something else. Only failures that
 * really are the provider's (timeout, unreachable, bad answer, bad document) qualify: every other `TypeError` or bare
 * `JOSEError` is a bug of ours and must stay a 500 (never a "provider unavailable" 503 that blames the provider).
 */
function unavailableReason(error: unknown): ProviderUnavailableReason | undefined {
  if (error instanceof errors.JWKSTimeout) return 'JWKS_TIMEOUT';
  if (error instanceof errors.JWKSInvalid || error instanceof errors.JWKSMultipleMatchingKeys || error instanceof errors.JWKInvalid) return 'JWKS_INVALID';
  if (isFetchFailure(error) || isBadKeySetAnswer(error)) return 'JWKS_FETCH_FAILED';
  return undefined;
}

/**
 * `ExternalTokenVerifier` over `jose` (ADR-0016). Only issuers configured as agent providers are accepted, each
 * verified with its own JWKS; the audience must be the staff-only `tasuke-agent`. A rejection carries a reason
 * for the log; the caller only ever sees the generic error, or a 503 when the provider itself is unavailable.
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

  async verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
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
        algorithms: [...EXTERNAL_TOKEN_ALGORITHMS],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp'],
        currentDate: this.clock.now(),
      });
      const subject = payload.sub;
      if (subject === undefined || subject === '' || subject.length > MAX_SUBJECT_LENGTH) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      return Ok({ provider: entry.provider.name, subject });
    } catch (error) {
      // Order matters: what is wrong with the credential (401), then what is wrong with the provider (503); an error
      // that is neither is a fault of ours and surfaces as a 500 instead of being blamed on the caller.
      const reason = credentialFailureReason(error);
      if (reason !== undefined) return Err(new AuthenticationFailedError(reason));
      if (error instanceof errors.JWKSNoMatchingKey) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
      const unavailable = unavailableReason(error);
      if (unavailable !== undefined) return Err(new IdentityProviderUnavailableError(entry.provider.name, unavailable));
      throw error;
    }
  }
}
