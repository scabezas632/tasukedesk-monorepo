import { createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import type { GuardedFetch } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import type { UrlRule } from '../../domain/oidc-settings.js';
import { oidcFetchesOf } from './oidc-fetches.js';
import type { OidcFetches } from './oidc-fetches.js';
import { jwksFetchFailureKind } from '../../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason, jwksUnavailableReason } from '../../../shared/infrastructure/jose/jose-errors.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { IdTokenClaims, IdTokenExpectation, IdTokenVerifier } from '../../application/ports/oidc-sign-in.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import type { ProviderUnavailableReason } from '../../domain/identity.errors.js';
import { EXTERNAL_TOKEN_ALGORITHMS } from '../jose-external-token.verifier.js';

const MAX_SUBJECT_LENGTH = 255;
const MAX_KEY_SETS = 100;

const text = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);

function unavailableReason(error: unknown): ProviderUnavailableReason | undefined {
  const kind = jwksFetchFailureKind(error);
  if (kind === 'BLOCKED_ADDRESS') return 'JWKS_BLOCKED';
  if (kind === 'TOO_LARGE') return 'JWKS_TOO_LARGE';
  return jwksUnavailableReason(error);
}

/**
 * `IdTokenVerifier` over `jose` (OIDC Core §3.1.3.7, ADR-0046 §3): the signature with the provider's key set (fetched through the guarded fetch of what an organization
 * configures, cached per URL in a bounded LRU, a refetch on an unknown `kid` at most every 30 s), an asymmetric algorithm, the issuer, the client id among the audiences and,
 * when it says one or there are several audiences, as `azp`; an `exp` ahead and an `iat` neither in the future nor before the attempt started. A rejection is the generic 401
 * with a reason for the log; a key set that cannot be used is the provider being unavailable (503).
 */
export class JoseIdTokenVerifier implements IdTokenVerifier {
  private readonly keySets = new Map<string, JWTVerifyGetKey>();

  private readonly keyResolver: (jwksUri: string, rule: UrlRule) => JWTVerifyGetKey;

  constructor(
    private readonly clock: Clock,
    fetch: GuardedFetch | OidcFetches,
    /** Replaced in tests: a local key set, no network. */
    keyResolver?: (jwksUri: string, rule: UrlRule) => JWTVerifyGetKey,
  ) {
    const fetches = oidcFetchesOf(fetch);
    this.keyResolver =
      keyResolver ?? ((jwksUri, rule) => createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000, [customFetch]: fetches[rule] }));
  }

  async verify(idToken: string, expected: IdTokenExpectation): Promise<Result<IdTokenClaims, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    const failed = (reason: ConstructorParameters<typeof AuthenticationFailedError>[0]): Result<never, AuthenticationFailedError> => Err(new AuthenticationFailedError(reason, expected.slug));
    try {
      const { payload } = await jwtVerify(idToken, this.keysOf(expected.jwksUri, expected.urlRule ?? 'STRICT'), {
        issuer: [...expected.issuers],
        audience: expected.clientId,
        algorithms: [...EXTERNAL_TOKEN_ALGORITHMS],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp', 'iat'],
        currentDate: this.clock.now(),
      });
      const subject = text(payload.sub);
      if (subject === undefined || subject.length > MAX_SUBJECT_LENGTH) return failed('INVALID_CLAIMS');
      // OIDC Core §3.1.3.7 (4, 5): several audiences need an `azp`, and an `azp` must be this client.
      const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
      const azp = payload['azp'];
      if ((audiences.length > 1 || azp !== undefined) && azp !== expected.clientId) return failed('INVALID_CLAIMS');
      const iat = payload.iat ?? 0;
      const nowSeconds = this.clock.now().getTime() / 1000;
      if (iat > nowSeconds + CLOCK_TOLERANCE_SECONDS || iat < expected.issuedNotBefore.getTime() / 1000 - CLOCK_TOLERANCE_SECONDS) return failed('INVALID_CLAIMS');
      const emailVerified = payload['email_verified'];
      return Ok({
        subject,
        nonce: text(payload['nonce']),
        email: text(payload['email']),
        emailVerified: emailVerified === true || emailVerified === 'true',
        hostedDomain: text(payload['hd']),
        name: text(payload['name']),
        picture: text(payload['picture']),
      });
    } catch (error) {
      const reason = credentialFailureReason(error);
      if (reason !== undefined) return failed(reason);
      if (error instanceof errors.JWKSNoMatchingKey) return failed('UNKNOWN_KEY');
      const unavailable = unavailableReason(error);
      if (unavailable !== undefined) return Err(new IdentityProviderUnavailableError(expected.slug, unavailable));
      throw error;
    }
  }

  /** Per (rule, URL): a URL of an organization is never fetched with the installation's looser fetch, even when an environment provider names the same one. */
  private keysOf(jwksUri: string, rule: UrlRule): JWTVerifyGetKey {
    const cacheKey = `${rule} ${jwksUri}`;
    const known = this.keySets.get(cacheKey);
    if (known !== undefined) {
      this.keySets.delete(cacheKey); // a use moves the entry to the end: the least recently used is first
      this.keySets.set(cacheKey, known);
      return known;
    }
    const created = this.keyResolver(jwksUri, rule);
    this.keySets.set(cacheKey, created);
    const oldest = this.keySets.keys().next().value;
    if (this.keySets.size > MAX_KEY_SETS && oldest !== undefined) this.keySets.delete(oldest);
    return created;
  }
}
