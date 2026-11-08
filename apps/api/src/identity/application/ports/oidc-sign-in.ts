import type { Option, Result } from '../../../shared/kernel/result.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { SealedSecret } from '../../../shared/kernel/sealed-secret.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';
import type { OidcSettings } from '../../domain/agent-identity-provider.js';
import type { UrlRule } from '../../domain/oidc-settings.js';

/**
 * A sign-in through an OIDC provider that was started and not finished yet (ADR-0046 §3): what binds the browser's return to it. Kept in the directory database (the
 * return names no organization: the attempt does) for a few minutes, used once. The `state` and the `nonce` are kept only as digests; the PKCE verifier, which must be
 * presented to the provider, sealed.
 */
export interface SignInAttempt {
  /** SHA-256 of the `state` sent to the provider: the key of the attempt. */
  readonly stateHash: string;
  readonly tenantId: TenantId;
  readonly providerId: string;
  /** Exactly as registered, normalized: the token request repeats it. */
  readonly redirectUri: string;
  /** SHA-256 of the `nonce` the ID token must carry. */
  readonly nonceHash: string;
  readonly codeVerifier: SealedSecret;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  /** ADR-0052 §4: the digest of the valid setup code the sign-in started with; the return claims the installation with it. */
  readonly setupCodeHash?: string;
  /** ADR-0069 §6: the digest of the valid agent invitation the sign-in started with; the return redeems it. */
  readonly invitationHash?: string;
  /** ADR-0102 §4.4: the agent of the session that started a link of another identity; only its own return completes it, and it never signs anybody in. */
  readonly linkAgentId?: string;
  /**
   * ADR-0103 §2 step 2, purpose `MCP_AUTHORIZATION`: the opaque reference of the MCP authorization the sign-in was started for (the digest of its transaction). Its return binds
   * the identity to that authorization and opens no panel session; a sign-in without it opens a panel session and binds nothing.
   */
  readonly mcpAuthorization?: string;
}

/**
 * The attempts in progress. `consume` is atomic: of two returns with one state exactly one gets the attempt, and an expired one is nobody's. `save` answers a conflict when
 * the state is taken already (F47: the caller hands out no authorization URL then); a store that cannot answer throws.
 */
export interface SignInAttemptStore {
  save(attempt: SignInAttempt): Promise<Result<void, ConcurrencyError>>;
  consume(stateHash: string, now: Date): Promise<Option<SignInAttempt>>;
}

/** The random values of an attempt (RFC 7636, OIDC Core §3.1.2.1) and the digests they are kept as. */
export interface SignInSecrets {
  /** A fresh value of at least 256 random bits, base64url. */
  random(): string;
  /** The PKCE S256 challenge of a verifier: base64url(SHA-256(verifier)). */
  challengeOf(verifier: string): string;
  /** SHA-256, hex: how a state or a nonce is kept and compared. */
  digestOf(value: string): string;
}

/** Enters the organization an attempt belongs to (the return of the browser names none): `false` when the global directory no longer holds it. */
export interface SignInTenant {
  enter(tenantId: TenantId): Promise<boolean>;
}

/** What redeeming a code needs of the provider: its settings (credentials sealed) and where its secrets are bound. */
export interface CodeRedemption {
  readonly provider: OidcSettings;
  readonly tenantId: TenantId;
  readonly slug: string;
  readonly code: string;
  readonly redirectUri: string;
  /** In the clear only between the store and the token request. */
  readonly codeVerifier: string;
  /** The fetch policy of the provider's URLs (F38): the installation's for a provider of the environment. Default STRICT. */
  readonly urlRule?: UrlRule;
}

/**
 * The token endpoint of an OIDC provider (RFC 6749 §4.1.3, ADR-0046 §3): the code, the redirect URI and the PKCE verifier, with the client authentication the provider was
 * configured with. Answers the ID token. A code the provider refuses is the generic authentication failure; a provider that cannot answer is unavailable (503).
 */
export interface OidcTokenClient {
  redeem(redemption: CodeRedemption): Promise<Result<{ readonly idToken: string }, AuthenticationFailedError | IdentityProviderUnavailableError>>;
}

/** What an ID token must be for this attempt: the provider's issuer(s), audience and key set, issued after the attempt started. */
export interface IdTokenExpectation {
  readonly slug: string;
  readonly issuers: readonly string[];
  readonly clientId: string;
  readonly jwksUri: string;
  /** When the attempt started: a token issued before it (the clock tolerance aside) was not issued for it. */
  readonly issuedNotBefore: Date;
  /** The fetch policy of the key set (F38): the installation's for a provider of the environment. Default STRICT. */
  readonly urlRule?: UrlRule;
}

/** The claims of a verified ID token Tasuke reads. Everything but the subject is optional; the e-mail is personal and never logged. */
export interface IdTokenClaims {
  readonly subject: string;
  readonly nonce: string | undefined;
  readonly email: string | undefined;
  readonly emailVerified: boolean;
  /** Google's hosted domain (the Workspace), when the account belongs to one. */
  readonly hostedDomain: string | undefined;
  readonly name: string | undefined;
  /** ADR-0102 §2.7: the `picture` claim as it came, a URL of the provider. Never logged. Kept only on the session, and only when it is https and the provider is trusted. */
  readonly picture: string | undefined;
}

/** Verifies an ID token (OIDC Core §3.1.3.7): signature with the provider's keys (guarded fetch), `iss`, `aud`/`azp`, `exp`, `iat`. The nonce is the caller's to compare. */
export interface IdTokenVerifier {
  verify(idToken: string, expected: IdTokenExpectation): Promise<Result<IdTokenClaims, AuthenticationFailedError | IdentityProviderUnavailableError>>;
}
