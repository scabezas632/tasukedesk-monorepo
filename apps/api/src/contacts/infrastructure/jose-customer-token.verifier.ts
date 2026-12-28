import { createLocalJWKSet, createRemoteJWKSet, customFetch, errors, jwtVerify } from 'jose';
import type { JWTPayload, JWTVerifyGetKey } from 'jose';
import { createJwksFetch, jwksFetchFailureKind } from '../../shared/infrastructure/jose/guarded-jwks-fetch.js';
import { CLOCK_TOLERANCE_SECONDS, credentialFailureReason, jwksUnavailableReason } from '../../shared/infrastructure/jose/jose-errors.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CustomerIdentityConfig, CustomerIdentityOwner, CustomerTokenClaims, CustomerTokenVerifier } from '../application/ports/customer-token.verifier.js';
import type { PortalSignInClaims, PortalSignInVerifier } from '../application/ports/portal-tokens.js';
import { CustomerAuthenticationFailedError, CustomerIdentityUnavailableError } from '../domain/customer-authentication.errors.js';
import type { CustomerAuthenticationFailureReason, CustomerIdentityUnavailableReason } from '../domain/customer-authentication.errors.js';
import { cleanDisplayName } from '../domain/contact.js';
import { normalizeEmail } from '../domain/email.js';
import { parseCustomerTokenData } from './customer-token-data.schema.js';

/** Golden rule 10: customer tokens (`tasuke-contact`), agent tokens (`tasuke-api`) and staff provider tokens (`tasuke-agent`) are never interchangeable. */
export const CUSTOMER_AUDIENCE = 'tasuke-contact';
/** ADR-0023: "vigencia corta (minutos)". A token that lives longer is refused: a stolen one serves until it expires. */
export const MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS = 15 * 60;
/** ADR-0176 §4: what a product signs so that its customer enters its portal. The token of the widget opens no session there, and this one is of no use in the widget. */
export const PORTAL_AUDIENCE = 'tasuke-portal';
export const MAX_PORTAL_TOKEN_LIFETIME_SECONDS = 5 * 60;
const MAX_SUBJECT_LENGTH = 255;
/** The `nonce` and the `jti` of a token for a portal. */
const MAX_TOKEN_ID_LENGTH = 255;
const MAX_COMPANY_LENGTH = 200;
const DEFAULT_MAX_KEY_SETS = 100;

/**
 * The key set of a product's URL, fetched on demand through the guarded fetch (public addresses only, no redirects, size cap):
 * keys are cached for 10 minutes, a `kid` the cache does not know refetches at most once every 30 seconds and a fetch gives up
 * after 3 seconds. `jose` caches per resolver, so one is kept per URL, never created per request.
 */
const guardedFetch = createJwksFetch();
const remoteKeys = (jwksUri: string): JWTVerifyGetKey =>
  createRemoteJWKSet(new URL(jwksUri), { timeoutDuration: 3000, cooldownDuration: 30_000, cacheMaxAge: 600_000, [customFetch]: guardedFetch });

/** The claims a contact is made of, or `undefined` when one is missing or unusable. Nothing of a claim is ever echoed. */
function claimsOf(payload: JWTPayload): CustomerTokenClaims | undefined {
  const { sub, email, name, company, companyScope } = payload as Record<string, unknown>;
  if (typeof sub !== 'string' || sub === '' || sub.length > MAX_SUBJECT_LENGTH) return undefined;
  const address = typeof email === 'string' ? normalizeEmail(email) : undefined;
  if (address === undefined) return undefined;
  const displayName = typeof name === 'string' ? cleanDisplayName(name) : undefined;
  if (displayName === undefined) return undefined;
  if (company !== undefined && typeof company !== 'string') return undefined;
  const companyName = company?.trim();
  if (companyName !== undefined && companyName.length > MAX_COMPANY_LENGTH) return undefined;
  if (companyScope !== undefined && typeof companyScope !== 'boolean') return undefined;
  return { externalUserId: sub, email: address, displayName, companyScope: companyScope === true, ...(companyName === undefined || companyName === '' ? {} : { companyName }) };
}

const isTokenId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= MAX_TOKEN_ID_LENGTH;

/** What `jose` or the guarded fetch says about why the key set could not be used, or `undefined` when the error is something else (a bug of ours). */
function unavailableReason(error: unknown): CustomerIdentityUnavailableReason | undefined {
  const kind = jwksFetchFailureKind(error);
  if (kind === 'BLOCKED_ADDRESS') return 'JWKS_BLOCKED';
  if (kind === 'TOO_LARGE') return 'JWKS_TOO_LARGE';
  return jwksUnavailableReason(error);
}

const invalid = (reason: CustomerAuthenticationFailureReason): Err<CustomerAuthenticationFailedError> => Err(new CustomerAuthenticationFailedError(reason));

/** The id of the product or of the group whose key set failed, for the log: an owner names exactly one of the two (`CustomerIdentityOwner`). */
const ownerIdOf = (owner: CustomerIdentityOwner): string => (owner.groupId === undefined ? owner.productId : owner.groupId);

/**
 * `CustomerTokenVerifier` over `jose` (ADR-0023). The token is verified ONLY with the key set and issuer of the product it was
 * presented for, with the algorithms that product allowed (asymmetric only, `none` and HMAC never), the audience
 * `tasuke-contact`, a lifetime of at most 15 minutes, `sub`, `email` and `name` required and `company`, `companyScope` optional. The optional
 * `tasuke_fields` and `tasuke_context` (ADR-0118 §7, §8) are read last and answered apart, as `tokenData`.
 * What a product signs for its portal (ADR-0176 §4) is verified in the same way, for an audience of its own.
 * A rejection carries a reason for the log; the caller only ever sees the generic error, or a 503 when the product's key set is the problem.
 */
export class JoseCustomerTokenVerifier implements CustomerTokenVerifier, PortalSignInVerifier {
  private readonly keySets = new Map<string, JWTVerifyGetKey>();

  constructor(
    private readonly clock: Clock,
    /** Replaced in tests with a local key set: no network. */
    private readonly keyResolver: (jwksUri: string) => JWTVerifyGetKey = remoteKeys,
    private readonly options: { readonly maxKeySets?: number } = {},
  ) {}

  async verify(token: string, config: CustomerIdentityConfig): Promise<Result<CustomerTokenClaims, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>> {
    const verified = await this.payloadOf(token, config, { audience: CUSTOMER_AUDIENCE, maxLifetimeSeconds: MAX_CUSTOMER_TOKEN_LIFETIME_SECONDS });
    if (verified.isErr()) return Err(verified.unwrapErr());
    const payload = verified.unwrap();
    const claims = claimsOf(payload);
    if (claims === undefined) return invalid('INVALID_CLAIMS');
    // ADR-0118 §7, §8: read only once the token proved to be this product's, for Tasuke and alive; a broken claim refuses the token, never truncated.
    const tokenData = parseCustomerTokenData(payload);
    if (tokenData === 'INVALID') return invalid('INVALID_FIELD_CLAIMS');
    return Ok(tokenData === undefined ? claims : { ...claims, tokenData });
  }

  async verifyForPortal(token: string, config: CustomerIdentityConfig): Promise<Result<PortalSignInClaims, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>> {
    const verified = await this.payloadOf(token, config, { audience: PORTAL_AUDIENCE, maxLifetimeSeconds: MAX_PORTAL_TOKEN_LIFETIME_SECONDS });
    if (verified.isErr()) return Err(verified.unwrapErr());
    const payload = verified.unwrap();
    const [customer, { aud, nonce, jti, exp = 0 }] = [claimsOf(payload), payload];
    // `aud` is the portal's already: it may be a text or a list, but of nobody else.
    if (customer === undefined || [aud].flat().length !== 1 || !isTokenId(nonce) || !isTokenId(jti)) return invalid('INVALID_CLAIMS');
    return Ok({ customer, nonce, jti, uselessFrom: new Date((exp + CLOCK_TOLERANCE_SECONDS) * 1000) });
  }

  /** What a token says, once its product signed it, for `audience`, and it is alive and short enough. */
  private async payloadOf(
    token: string,
    config: CustomerIdentityConfig,
    { audience, maxLifetimeSeconds }: { readonly audience: string; readonly maxLifetimeSeconds: number },
  ): Promise<Result<JWTPayload, CustomerAuthenticationFailedError | CustomerIdentityUnavailableError>> {
    try {
      const { payload } = await jwtVerify(token, this.keysOf(config), {
        issuer: config.issuer,
        audience,
        algorithms: [...config.algorithms],
        clockTolerance: CLOCK_TOLERANCE_SECONDS,
        requiredClaims: ['iss', 'aud', 'sub', 'exp', 'iat'],
        currentDate: this.clock.now(),
      });
      const [issuedAt, expiresAt] = [payload.iat ?? 0, payload.exp ?? 0];
      const nowSeconds = Math.floor(this.clock.now().getTime() / 1000);
      if (expiresAt - issuedAt > maxLifetimeSeconds || issuedAt > nowSeconds + CLOCK_TOLERANCE_SECONDS) return invalid('INVALID_CLAIMS');
      return Ok(payload);
    } catch (error) {
      // Order matters: what is wrong with the credential (401), then what is wrong with the product's key set (503); an error
      // that is neither is a fault of ours and surfaces as a 500 instead of being blamed on the caller or on the product.
      const reason = credentialFailureReason(error);
      if (reason !== undefined) return invalid(reason);
      if (error instanceof errors.JWKSNoMatchingKey) return invalid('UNKNOWN_KEY');
      const unavailable = unavailableReason(error);
      if (unavailable !== undefined) return Err(new CustomerIdentityUnavailableError(ownerIdOf(config.owner), unavailable));
      throw error;
    }
  }

  /**
   * The keys that verify a token of this product: its key set URL, fetched and cached, or the public keys it configured (ADR-0023, ADR-0044), which are never
   * fetched. A configuration's keys are kept by their content, so a product that rotates them is verified with the new ones at once.
   */
  private keysOf(config: CustomerIdentityConfig): JWTVerifyGetKey {
    if (config.jwksUri !== null) return this.keysFor(config.jwksUri, () => this.keyResolver(config.jwksUri as string));
    const keys = config.publicKeys.map((key) => ({ ...key }));
    return this.keysFor(`keys:${JSON.stringify(keys)}`, () => createLocalJWKSet({ keys }));
  }

  /**
   * One resolver per URL, so its cache of keys survives between requests; bounded, forgetting the one used LEAST recently (a
   * `Map` iterates in insertion order, so a use moves the entry to the end): a product whose customers keep signing in keeps
   * its keys while URLs that came and went are the ones forgotten.
   */
  private keysFor(cacheKey: string, create: () => JWTVerifyGetKey): JWTVerifyGetKey {
    const known = this.keySets.get(cacheKey);
    if (known !== undefined) {
      this.keySets.delete(cacheKey);
      this.keySets.set(cacheKey, known);
      return known;
    }
    const created = create();
    this.keySets.set(cacheKey, created);
    const max = this.options.maxKeySets ?? DEFAULT_MAX_KEY_SETS;
    while (this.keySets.size > max) {
      const leastRecentlyUsed = this.keySets.keys().next().value;
      if (leastRecentlyUsed === undefined) break;
      this.keySets.delete(leastRecentlyUsed);
    }
    return created;
  }
}
