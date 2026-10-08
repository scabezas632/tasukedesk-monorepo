import type { Result } from '../../../shared/kernel/result.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';

/** Who a token of an agent identity provider says the caller is. Verified, but not yet linked to an `Agent`. */
export interface ExternalIdentity {
  /** The configured provider name (the one stored in `Agent.identities`), never the raw issuer URL. */
  readonly provider: string;
  /** Opaque, possibly personal: never logged. */
  readonly subject: string;
  /**
   * Gives back the single-use claim the verification took on the token, so the same token can be presented again. A login calls it when it fails after the verification for a reason that is
   * not the token's (the budget of the identity, a store that could not write). Absent when nothing was claimed. A release that cannot be done leaves the token burned: it never throws.
   */
  readonly release?: () => Promise<void>;
}

/**
 * Verifies a token of a configured agent identity provider (ADR-0016): signature, issuer, audience, expiry.
 * A bad credential is `AuthenticationFailedError`; a provider that cannot answer is `IdentityProviderUnavailableError`.
 */
export interface ExternalTokenVerifier {
  verify(token: string): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>>;
}

export interface IssuedAgentToken {
  readonly accessToken: string;
  /** Seconds until it expires. */
  readonly expiresIn: number;
}

/** Issues the Tasuke agent access token. It identifies the agent only: roles are loaded per request (rule 9). */
export interface AgentTokenIssuer {
  issue(agentId: string): Promise<IssuedAgentToken>;
}

/** Verifies a Tasuke agent access token and answers the agent id it was issued for. */
export interface AgentTokenVerifier {
  verify(token: string): Promise<Result<string, AuthenticationFailedError>>;
}
