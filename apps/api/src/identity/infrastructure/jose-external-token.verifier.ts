import http from 'node:http';
import { calculateJwkThumbprint, createRemoteJWKSet, customFetch, decodeJwt, errors, jwtVerify } from 'jose';
import type { FetchImplementation, JWTVerifyGetKey } from 'jose';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { ExternalIdentity, ExternalTokenVerifier, KeySetFetchPolicy, TrustedProvider } from '../application/ports/agent-tokens.js';
import type { UsedTokenStore } from '../application/ports/used-token.store.js';
import { AuthenticationFailedError, IdentityProviderUnavailableError } from '../domain/identity.errors.js';
import type { ProviderUnavailableReason } from '../domain/identity.errors.js';
import { createJwksFetch, jwksFetchFailureKind } from '../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { isLoopbackAddress, isPublicAddress } from '../../shared/infrastructure/jose/public-address.js';
import { jwksUnavailableReason } from '../../shared/infrastructure/jose/jose-errors.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason } from './jose-shared.js';

/** Asymmetric only: `none` and the HS* family are never in the list (ADR-0016, golden rule 10). Frozen: nothing widens it at runtime. */
export const EXTERNAL_TOKEN_ALGORITHMS: readonly string[] = Object.freeze(['RS256', 'ES256', 'EdDSA']);
const MAX_SUBJECT_LENGTH = 255;
const MAX_JTI_LENGTH = 255;
const DEFAULT_MAX_KEY_SETS = 100;

/**
 * The guarded fetch of each policy (ADR-0046 §9): public addresses only for what an organization configures (https, the rules of the customers' key sets), and public or
 * loopback for the installation's own providers, whose URL rule allows plain http on this machine (the development identity provider). Neither follows a redirect, and
 * both cap the answer.
 */
const FETCHES: Readonly<Record<KeySetFetchPolicy, { readonly https: FetchImplementation; readonly http?: FetchImplementation }>> = {
  STRICT: { https: createJwksFetch() },
  INSTALLATION: {
    https: createJwksFetch({ checkAddress: (address) => isPublicAddress(address) || isLoopbackAddress(address) }),
    http: createJwksFetch({ transport: http, checkAddress: isLoopbackAddress }),
  },
};

/** The fetch for `jwksUri` under `policy`: plain http exists only for the installation (and only to loopback); anything else is fetched over https and judged by its rules. */
function fetchFor(policy: KeySetFetchPolicy, jwksUri: string): FetchImplementation {
  const fetches = FETCHES[policy];
  return jwksUri.startsWith('http:') && fetches.http !== undefined ? fetches.http : fetches.https;
}

/**
 * The key set of a provider fetched on demand through the guarded fetch: keys are cached for 10 minutes, a `kid` the cache does not know refetches at most once every 30
 * seconds (cooldown, so unknown-kid floods cannot hammer the provider) and a fetch gives up after 3 seconds. `jose` caches per resolver, so the verifier keeps one per
 * (policy, URL) instead of creating one per request.
 */
const remoteKeys = (provider: TrustedProvider): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(provider.jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000, [customFetch]: fetchFor(provider.fetchPolicy, provider.jwksUri) });

/** Why a key set could not be used, the guard's own refusals included, or `undefined` when the error is something else (a bug of ours). */
function unavailableReason(error: unknown): ProviderUnavailableReason | undefined {
  const kind = jwksFetchFailureKind(error);
  if (kind === 'BLOCKED_ADDRESS') return 'JWKS_BLOCKED';
  if (kind === 'TOO_LARGE') return 'JWKS_TOO_LARGE';
  return jwksUnavailableReason(error);
}

export interface ExternalTokenVerifierOptions {
  /** How many key sets are kept (least recently used forgotten first). Default 100. */
  readonly maxKeySets?: number;
}

/**
 * `ExternalTokenVerifier` over `jose` (ADR-0016, ADR-0046 §7). The caller resolved the organization of the sign-in and hands over its enabled providers: the token's issuer must
 * be one of THEIRS (the organization is never inferred from `iss`), verified with that provider's key set, audience and token rules. A rejection carries a reason for the log; the
 * caller only ever sees the generic error, or a 503 when the provider itself is unavailable.
 *
 * A8: a provider token is a bearer credential, so each provider also sets how long one may live (`maxTokenAgeSeconds`: `exp - iat` above it, or no `iat`, is refused) and whether
 * it is single use (`requireJti`: the `jti` is required and remembered until the token could no longer verify, and a second presentation is `TOKEN_REPLAYED`). The memory is keyed
 * by the key that verified the signature (its RFC 7638 thumbprint, never the text of the key set URL), the token's issuer and its `jti`, in the whole installation (ADR-0046 §6,
 * F27, F33): a token used in one organization is refused in every other one that trusts the same keys, whatever spelling of the URL each wrote, and an organization that copies
 * another's issuer string with keys of its own cannot burn the other's tokens. The
 * token is remembered only after every other check passed, and a login that fails afterwards for another reason gives it back (`ExternalIdentity.release`).
 *
 * Key sets are shared per (fetch policy, URL) in a bounded LRU: organizations that trust the same provider share its keys, and an organization's URL is never fetched with the
 * installation's looser rule.
 */
export class JoseExternalTokenVerifier implements ExternalTokenVerifier {
  private readonly keySets = new Map<string, JWTVerifyGetKey>();

  constructor(
    private readonly clock: Clock,
    private readonly usedTokens: UsedTokenStore,
    /** Replaced in tests with a local key set: no network. */
    private readonly keyResolver: (provider: TrustedProvider) => JWTVerifyGetKey = remoteKeys,
    private readonly options: ExternalTokenVerifierOptions = {},
  ) {}

  async verify(token: string, providers: readonly TrustedProvider[]): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>> {
    // The issuer is read BEFORE verifying only to pick the provider: nothing of it is trusted until the signature holds.
    let issuer: unknown;
    try {
      issuer = decodeJwt(token).iss;
    } catch {
      return Err(new AuthenticationFailedError('MALFORMED_TOKEN'));
    }
    const provider = typeof issuer === 'string' ? providers.find((candidate) => candidate.issuer === issuer) : undefined;
    if (provider === undefined) return Err(new AuthenticationFailedError('UNKNOWN_ISSUER'));
    try {
      const { payload, key } = await jwtVerify(token, this.keysOf(provider), {
        issuer: provider.issuer,
        audience: provider.audience,
        algorithms: [...EXTERNAL_TOKEN_ALGORITHMS],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['sub', 'exp'],
        currentDate: this.clock.now(),
      });
      const subject = payload.sub;
      if (subject === undefined || subject === '' || subject.length > MAX_SUBJECT_LENGTH) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      const { iat, exp, jti } = payload;
      const nowSeconds = Math.floor(this.clock.now().getTime() / 1000);
      if (typeof iat !== 'number' || exp === undefined) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      if (exp - iat > provider.maxTokenAgeSeconds) return Err(new AuthenticationFailedError('TOKEN_TOO_LONG_LIVED'));
      // `exp - iat` bounds the life only relative to `iat`: an `iat` (and `exp`) far ahead would pass it and live until `exp`. With `iat` no later than now plus the tolerance, the
      // remaining life is at most `maxTokenAgeSeconds` plus the tolerance, so one check covers both. Done here rather than with the `maxTokenAge` option of `jwtVerify`, which counts
      // the age from `iat` against the clock (it does not bound `exp`, and a missing `iat` is a different failure than the one this verifier reports).
      if (iat > nowSeconds + CLOCK_TOLERANCE_SECONDS) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      const hasJti = jti !== undefined;
      if (hasJti && (typeof jti !== 'string' || jti === '' || jti.length > MAX_JTI_LENGTH)) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      if (!hasJti && provider.requireJti) return Err(new AuthenticationFailedError('INVALID_CLAIMS'));
      // ADR-0102 §3.2: a product may name the person in its hand-off; the sign-in syncs it into the display name. Never logged.
      const name = typeof payload['name'] === 'string' && payload['name'] !== '' ? { name: payload['name'] } : {};
      if (!hasJti) return Ok({ provider: provider.slug, subject, ...name });
      // Until the token could no longer verify (its `exp` plus the tolerance `jwtVerify` allows): a replay inside the tolerance is still a replay. A store that cannot answer throws.
      // Bound to the key that verified the signature (F27, F33): the same keys under two spellings of a URL are one namespace, keys of one's own another.
      if (key instanceof Uint8Array) throw new Error('A provider token was verified with a symmetric key'); // unreachable: the algorithm allowlist is asymmetric only
      const used = { verifyingKey: await calculateJwkThumbprint(key, 'sha256'), issuer: provider.issuer, jti };
      const fresh = await this.usedTokens.claim(used, new Date((exp + CLOCK_TOLERANCE_SECONDS) * 1000));
      if (!fresh) return Err(new AuthenticationFailedError('TOKEN_REPLAYED', provider.slug));
      // F43: the claim is taken here, atomically with the verification (so of concurrent presentations exactly one wins), but the login still has steps that can fail for reasons that are
      // not the token's. The caller gives the claim back through `release` when one does, instead of this verifier claiming later and opening a window where two presentations both pass.
      return Ok({ provider: provider.slug, subject, ...name, release: () => this.usedTokens.release(used) });
    } catch (error) {
      // Order matters: what is wrong with the credential (401), then what is wrong with the provider (503); an error
      // that is neither is a fault of ours and surfaces as a 500 instead of being blamed on the caller.
      const reason = credentialFailureReason(error);
      if (reason !== undefined) return Err(new AuthenticationFailedError(reason));
      if (error instanceof errors.JWKSNoMatchingKey) return Err(new AuthenticationFailedError('UNKNOWN_KEY'));
      const unavailable = unavailableReason(error);
      if (unavailable !== undefined) return Err(new IdentityProviderUnavailableError(provider.slug, unavailable));
      throw error;
    }
  }

  /** The key set of (policy, URL), kept between requests and shared by every provider that names them; bounded, forgetting the one used least recently. */
  private keysOf(provider: TrustedProvider): JWTVerifyGetKey {
    const key = `${provider.fetchPolicy} ${provider.jwksUri}`;
    const known = this.keySets.get(key);
    if (known !== undefined) {
      this.keySets.delete(key); // a `Map` iterates in insertion order: a use moves the entry to the end
      this.keySets.set(key, known);
      return known;
    }
    const created = this.keyResolver(provider);
    this.keySets.set(key, created);
    const max = this.options.maxKeySets ?? DEFAULT_MAX_KEY_SETS;
    while (this.keySets.size > max) {
      const leastRecentlyUsed = this.keySets.keys().next().value;
      if (leastRecentlyUsed === undefined) break;
      this.keySets.delete(leastRecentlyUsed);
    }
    return created;
  }
}
