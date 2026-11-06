import type { Result } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { AuthenticationFailedError, IdentityProviderUnavailableError } from '../../domain/identity.errors.js';

/** Who a token of an agent identity provider says the caller is. Verified, but not yet linked to an `Agent`. */
export interface ExternalIdentity {
  /** The slug of the provider of the organization that vouched for the token (the one stored in `Agent.identities`), never the raw issuer URL. */
  readonly provider: string;
  /** Opaque, possibly personal: never logged. */
  readonly subject: string;
  /** ADR-0102 §3.2: the `name` claim of the hand-off, when the product sends one (optional in the bridge contract). Never logged, never recorded. */
  readonly name?: string;
  /**
   * Gives back the single-use claim the verification took on the token, so the same token can be presented again. A login calls it when it fails after the verification for a reason that is
   * not the token's and BEFORE anything was written (the budget of the identity, no agent, a token that could not be signed, a write refused for certain). Absent when nothing was claimed.
   * A release that cannot be done REJECTS (the store did not answer): callers do not call this directly but through `AdmittedAgent.release`, which logs it and leaves the token burned.
   */
  readonly release?: () => Promise<void>;
}

/** How a provider's key set may be fetched (ADR-0046 §9): the strict rules of what an organization configures, or the installation's own rule (loopback allowed). */
export type KeySetFetchPolicy = 'STRICT' | 'INSTALLATION';

/** What the verification needs of one enabled provider of the organization of the sign-in: plain data, read from the provider by the use case. */
export interface TrustedProvider {
  readonly slug: string;
  /** Compared exactly with the token's `iss`. */
  readonly issuer: string;
  readonly jwksUri: string;
  readonly audience: string;
  readonly requireJti: boolean;
  readonly maxTokenAgeSeconds: number;
  readonly fetchPolicy: KeySetFetchPolicy;
}

/**
 * Verifies a token of an agent identity provider (ADR-0016, ADR-0046 §7) against the enabled providers of the organization the sign-in was resolved to, which the caller reads first:
 * the token's `iss` picks one of THEM (the organization never comes from `iss`), then signature, audience, expiry, life and single use. No match (or no provider at all) is the same
 * generic `AuthenticationFailedError` as any bad token; a provider that cannot answer is `IdentityProviderUnavailableError`.
 */
export interface ExternalTokenVerifier {
  verify(token: string, providers: readonly TrustedProvider[]): Promise<Result<ExternalIdentity, AuthenticationFailedError | IdentityProviderUnavailableError>>;
}

export interface IssuedAgentToken {
  readonly accessToken: string;
  /** Seconds until it expires. */
  readonly expiresIn: number;
}

/**
 * Issues the Tasuke agent access token. It identifies the agent and the tenant it was let in (`tid`, Q5 of ADR-0030) only: roles are loaded per request
 * (rule 9), and the tenant is checked against the agent the guard loads, so it grants nothing by itself.
 */
export interface AgentTokenIssuer {
  /** `sessionId`: the panel session the token belongs to (ADR-0040), named in the token (`sid`) so a request can tell which session it came through (ADR-0102 §4, §2.7); absent for a token exchange. */
  issue(agentId: string, tenantId: TenantId, sessionId?: string): Promise<IssuedAgentToken>;
}

/** Who a verified Tasuke agent access token was issued for. */
export interface VerifiedAgentToken {
  readonly agentId: string;
  readonly tenantId: TenantId;
  /** The panel session it was issued for; absent for a token of the exchange and for tokens issued before sessions were named. Grants nothing by itself. */
  readonly sessionId?: string;
}

/** Verifies a Tasuke agent access token and answers the agent and the tenant it was issued for. */
export interface AgentTokenVerifier {
  verify(token: string): Promise<Result<VerifiedAgentToken, AuthenticationFailedError>>;
}
