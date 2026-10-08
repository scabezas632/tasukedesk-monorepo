import { createRemoteJWKSet, decodeJwt, errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ExternalIdentity, ExternalTokenVerifier } from '../application/ports/agent-tokens.js';
import type { UsedTokenStore } from '../application/ports/used-token.store.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import { providerSettings } from './config/agent-auth.config.js';
import type { AgentIdentityProviderConfig } from './config/agent-auth.config.js';
import { jwksUnavailableReason } from '../../shared/infrastructure/jose/jose-errors.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason } from './jose-shared.js';

/** Asymmetric only: `none` and the HS* family are never in the list (ADR-0016, golden rule 10). Frozen: nothing widens it at runtime. */
export const EXTERNAL_TOKEN_ALGORITHMS: readonly string[] = Object.freeze(['RS256', 'ES256', 'EdDSA']);
const MAX_SUBJECT_LENGTH = 255;
const MAX_JTI_LENGTH = 255;

/**
 * JWKS of a provider fetched on demand: keys are cached for 10 minutes, a `kid` the cache does not know refetches
 * at most once every 30 seconds (cooldown, so unknown-kid floods cannot hammer the provider) and a fetch gives up
 * after 3 seconds. `jose` caches per resolver, so this is created once per provider, never per request.
 */
const remoteKeys = (provider: AgentIdentityProviderConfig): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(provider.jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000 });

/**
 * `ExternalTokenVerifier` over `jose` (ADR-0016). Only issuers configured as agent providers are accepted, each
 * verified with its own JWKS; the audience must be the staff-only `tasuke-agent`. A rejection carries a reason
 * for the log; the caller only ever sees the generic error, or a 503 when the provider itself is unavailable.
 *
 * A8: a provider token is a bearer credential, so each provider also sets how long one may live (`maxTokenAgeSeconds`, default 60: `exp - iat` above it, or no `iat`, is refused) and whether
 * it is single use (`requireJti`, default true: the `jti` is required and remembered until the token could no longer verify, and a second presentation is `TOKEN_REPLAYED`). A provider
 * whose tokens carry no `jti` (an OIDC ID token) is configured with `requireJti: false` and relies on the age alone. The token is remembered only after every other check passed, and a login that fails afterwards for another reason gives it back (`ExternalIdentity.release`).
 */
export class JoseExternalTokenVerifier implements ExternalTokenVerifier {
  private readonly byIssuer: ReadonlyMap<string, { provider: AgentIdentityProviderConfig; keys: JWTVerifyGetKey }>;

  constructor(
    providers: readonly AgentIdentityProviderConfig[],
    private readonly clock: Clock,
    private readonly usedTokens: UsedTokenStore,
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
      const { requireJti, maxTokenAgeSeconds } = providerSettings(entry.provider);
      const { iat, exp, jti } = payload;
      const nowSeconds = Math.floor(this.clock.now().getTime() / 1000);
      if (typeof iat !== 'number' || exp === undefined) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      if (exp - iat > maxTokenAgeSeconds) return Err(new AuthenticationFailedError('TOKEN_TOO_LONG_LIVED'));
      // `exp - iat` bounds the life only relative to `iat`: an `iat` (and `exp`) far ahead would pass it and live until `exp`. With `iat` no later than now plus the tolerance, the
      // remaining life is at most `maxTokenAgeSeconds` plus the tolerance, so one check covers both. Done here rather than with the `maxTokenAge` option of `jwtVerify`, which counts
      // the age from `iat` against the clock (it does not bound `exp`, and a missing `iat` is a different failure than the one this verifier reports).
      if (iat > nowSeconds + CLOCK_TOLERANCE_SECONDS) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      const hasJti = jti !== undefined;
      if (hasJti && (typeof jti !== 'string' || jti === '' || jti.length > MAX_JTI_LENGTH)) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      if (!hasJti && requireJti) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      if (!hasJti) return Ok({ provider: entry.provider.name, subject });
      // Until the token could no longer verify (its `exp` plus the tolerance `jwtVerify` allows): a replay inside the tolerance is still a replay. A store that cannot answer throws.
      const fresh = await this.usedTokens.claim(entry.provider.name, jti, new Date((exp + CLOCK_TOLERANCE_SECONDS) * 1000));
      if (!fresh) return Err(new AuthenticationFailedError('TOKEN_REPLAYED', entry.provider.name));
      // F43: the claim is taken here, atomically with the verification (so of concurrent presentations exactly one wins), but the login still has steps that can fail for reasons that are
      // not the token's. The caller gives the claim back through `release` when one does, instead of this verifier claiming later and opening a window where two presentations both pass.
      const provider = entry.provider.name;
      return Ok({ provider, subject, release: () => this.usedTokens.release(provider, jti) });
    } catch (error) {
      // Order matters: what is wrong with the credential (401), then what is wrong with the provider (503); an error
      // that is neither is a fault of ours and surfaces as a 500 instead of being blamed on the caller.
      const reason = credentialFailureReason(error);
      if (reason !== undefined) return Err(new AuthenticationFailedError(reason));
      if (error instanceof errors.JWKSNoMatchingKey) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
      const unavailable = jwksUnavailableReason(error);
      if (unavailable !== undefined) return Err(new IdentityProviderUnavailableError(entry.provider.name, unavailable));
      throw error;
    }
  }
}
