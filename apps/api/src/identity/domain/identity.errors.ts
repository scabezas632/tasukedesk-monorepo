import { DomainError } from '../../shared/kernel/domain-error.js';
import type { ProductRole } from '../../shared/kernel/actor-ref.js';

// Messages name fields, ids and roles only: never a subject, an e-mail or a display name (golden rule 7).

export class AgentNotFoundError extends DomainError {
  readonly code = 'AGENT_NOT_FOUND';
  constructor(agentId: string) {
    super(`Agent ${agentId} does not exist`);
  }
}

export class InvalidAgentDataError extends DomainError {
  readonly code = 'INVALID_AGENT_DATA';
  constructor(readonly field: 'displayName' | 'email' | 'provider' | 'subject' | 'productId' | 'reason') {
    super(`Invalid agent data: ${field}`, { problemField: { field } });
  }
}

/** Raised for the agent itself and, by the repository, when another agent already owns the identity. */
export class IdentityAlreadyLinkedError extends DomainError {
  readonly code = 'IDENTITY_ALREADY_LINKED';
  constructor(readonly provider: string) {
    super(`An identity of provider ${provider} is already linked`);
  }
}

export class IdentityNotLinkedError extends DomainError {
  readonly code = 'IDENTITY_NOT_LINKED';
  constructor(readonly provider: string) {
    super(`No such identity of provider ${provider} is linked`);
  }
}

export class MembershipAlreadyExistsError extends DomainError {
  readonly code = 'MEMBERSHIP_ALREADY_EXISTS';
  constructor(productId: string) {
    super(`The agent already has a role in product ${productId}`);
  }
}

export class MembershipNotFoundError extends DomainError {
  readonly code = 'MEMBERSHIP_NOT_FOUND';
  constructor(productId: string) {
    super(`The agent has no role in product ${productId}`);
  }
}

/** A list asked for a page that cannot exist: one error for the lists of every context (the kernel's), kept importable from here. */
export { InvalidListQueryError } from '../../shared/kernel/domain-error.js';

export class InsufficientRoleError extends DomainError {
  readonly code = 'INSUFFICIENT_ROLE';
  constructor(readonly required: ProductRole | 'TENANT_ADMIN') {
    super(`This action requires ${required}`);
  }
}

/** Decided rule: nobody grants or revokes roles or tenantAdmin to themselves, nor deactivates themselves. */
export class SelfAdministrationNotAllowedError extends DomainError {
  readonly code = 'SELF_ADMINISTRATION_NOT_ALLOWED';
  constructor() {
    super('An agent cannot change its own roles, tenant admin mark or activity');
  }
}

/** ADR-0026, ADR-0030: each tenant keeps at least one active TENANT_ADMIN, or nobody could administer agents again. */
export class LastTenantAdminError extends DomainError {
  readonly code = 'LAST_PLATFORM_ADMIN'; // published before ADR-0030 renamed the role: a code never changes
  constructor() {
    super('The last active tenant admin cannot lose the mark or be deactivated');
  }
}

/**
 * ADR-0046 §11, agent side: deactivating an agent, taking its tenant admin mark or unlinking one of its identities would leave the organization with no active tenant
 * admin able to sign in through an enabled provider. The sibling of `LastAdminSignInProviderError` (the provider side).
 */
export class LastSigningInTenantAdminError extends DomainError {
  readonly code = 'LAST_SIGNING_IN_TENANT_ADMIN';
  constructor() {
    super('No active tenant admin could sign in after this change');
  }
}

export class InvalidAgentSessionDataError extends DomainError {
  readonly code = 'INVALID_AGENT_SESSION_DATA';
  constructor(readonly field: 'agentId' | 'provider' | 'subject' | 'tokenHash') {
    super(`Invalid agent session data: ${field}`);
  }
}

/** What a presented refresh token turned out to be when it was not a good one (`AgentSession.verdictFor`). Never reaches the caller: the use case answers the one generic 401. */
export type SessionTokenVerdict = 'REFRESHABLE' | 'ROTATED_RECENTLY' | 'REUSED' | 'REVOKED' | 'EXPIRED' | 'UNKNOWN';

/** Why a session refused a token: what the token is (`SessionTokenVerdict`), or, for a token retired a moment ago, that the current token is not the successor derived for it (`confirmGraceReplay`). */
export type SessionTokenRejection = SessionTokenVerdict | 'SUCCESSOR_MISMATCH';

/** A session was asked to rotate (or to confirm a grace replay) with a token that does not fit, or while it is revoked or expired; `verdict` is what the token turned out to be. Nothing was changed. */
export class SessionTokenRejectedError extends DomainError {
  readonly code = 'SESSION_TOKEN_REJECTED';
  constructor(readonly verdict: SessionTokenRejection) {
    super('The refresh token cannot be used');
  }
}

/** Why authentication failed. Safe to log (constants, no token content); never sent to the caller. */
export type AuthenticationFailureReason =
  | 'MISSING_CREDENTIALS'
  | 'MALFORMED_TOKEN'
  | 'UNKNOWN_ISSUER'
  | 'ALGORITHM_NOT_ALLOWED'
  | 'BAD_SIGNATURE'
  | 'UNKNOWN_KEY'
  | 'TOKEN_EXPIRED'
  | 'INVALID_CLAIMS'
  // A8: the provider token's single use and short life, enforced by the API per provider.
  | 'TOKEN_REPLAYED'
  | 'TOKEN_TOO_LONG_LIVED'
  | 'INVALID_TOKEN'
  | 'AGENT_UNAVAILABLE'
  // ADR-0030 §3: an agent token naming a tenant the global directory does not hold.
  | 'UNKNOWN_TENANT'
  // S9, hosted mode: a sign-in that names no organization (there is no default one to sign in to).
  | 'TENANT_REQUIRED'
  // F17, Q4: a refresh of a session of a suspended organization (the caller gets the generic 401, the reason is the log's).
  | 'TENANT_SUSPENDED'
  | 'KEY_REVOKED'
  | 'BROWSER_ORIGIN'
  // ADR-0131 §4: the organization's switch for personal access tokens is off (for the log only: the caller gets the generic 401).
  | 'PERSONAL_ACCESS_TOKENS_DISABLED'
  // The session refresh (ADR-0040): for the log only, the caller always gets the same 401.
  | 'SESSION_INVALID'
  | 'SESSION_REUSED'
  | 'SESSION_REVOKED'
  | 'SESSION_EXPIRED'
  // ADR-0046 §12: the provider a session was opened through is disabled, deleted or gone.
  | 'PROVIDER_DISABLED'
  // ADR-0046 §3, the authorization code flow: a provider that is not one of the organization's OIDC providers, a redirect URI it did not register, a state no attempt holds (unknown,
  // used or expired), a code the provider refused, an ID token without the attempt's nonce, a Google account outside the Workspace domains.
  | 'UNKNOWN_PROVIDER'
  | 'REDIRECT_URI_NOT_ALLOWED'
  | 'UNKNOWN_SIGN_IN_ATTEMPT'
  | 'CODE_REJECTED'
  | 'NONCE_MISMATCH'
  | 'DOMAIN_NOT_ALLOWED'
  // ADR-0052 §4: a setup code that is not one of the organization's valid codes (wrong, expired, burned, or hosted mode, which has none).
  | 'SETUP_CODE_INVALID'
  // ADR-0052 §4: the return of a sign-in that started with a setup code could not claim the installation (already claimed, code burned meanwhile, identity of a
  // deactivated agent, a concurrent claim won).
  | 'SETUP_CLAIM_REFUSED'
  // ADR-0069 §6: an agent invitation the sign-in started with is unknown, expired, of another provider or of an agent no longer active (the outcome is the use case's log).
  | 'INVITATION_INVALID'
  // ADR-0069 §7: the return of a sign-in that started with an invitation could not redeem it (burned or expired meanwhile, its agent deactivated, a concurrent redeem won).
  | 'INVITATION_REDEEM_REFUSED'
  // ADR-0103 §2: a sign-in started for an MCP authorization came back to the panel's session door, a panel sign-in to an authorization's, one authorization's to another's, or
  // an MCP authorization was started together with an invitation or a setup code.
  | 'SIGN_IN_PURPOSE_MISMATCH';

/**
 * Every authentication failure (token exchange and guard) answers this one error with a constant message: the
 * caller cannot tell a bad token from an unknown or inactive agent. The `reason` is for the server log only.
 */
export class AuthenticationFailedError extends DomainError {
  readonly code = 'AUTHENTICATION_FAILED';
  constructor(
    readonly reason: AuthenticationFailureReason,
    /** The configured provider slug, when the provider vouched for the token (an identity no active agent holds): safe to log, never the subject. */
    readonly provider?: string,
  ) {
    super('Authentication failed');
  }
}

/**
 * F17, Q4: the organization of an authenticated agent is suspended. 403 on every route an agent authenticates for: the agent proved who they are with a token Tasuke
 * signed, so they learn why nothing works; customers, API keys and sign-ins of the organization get the generic 401 instead, so nobody else learns it. Its data is kept.
 */
export class TenantSuspendedError extends DomainError {
  readonly code = 'TENANT_SUSPENDED';
  constructor() {
    super('The organization is suspended');
  }
}

/**
 * A client knocked on the token exchange more often than the door allows: 429, with `Retry-After` (RFC 6585, RFC 9110). The message is constant and names nobody (the client is
 * an address, which is personal data and is never repeated); `retryAfterSeconds` is the header's value and is never part of the problem's text.
 */
export class RateLimitedError extends DomainError {
  readonly code = 'RATE_LIMITED';
  constructor(readonly retryAfterSeconds: number) {
    super('Too many requests');
  }
}

/** No signing key is configured (`AGENT_TOKEN_SIGNING_KEY`): the endpoint does not exist in this deployment. The providers are each organization's (ADR-0046). */
export class TokenExchangeDisabledError extends DomainError {
  readonly code = 'TOKEN_EXCHANGE_DISABLED';
  constructor() {
    super('Token exchange is not enabled');
  }
}

/** Why a provider's key set could not be used. Constants for the log: they say what failed, never what was fetched. */
/** `JWKS_BLOCKED` and `JWKS_TOO_LARGE` are the SSRF guard's own refusals (ADR-0046 §9): an address that is not allowed, an answer over the size cap. */
/** `TOKEN_ENDPOINT_FAILED`: the token endpoint of an OIDC provider did not answer, or answered without an ID token (ADR-0046 §3). */
export type ProviderUnavailableReason = 'JWKS_TIMEOUT' | 'JWKS_FETCH_FAILED' | 'JWKS_INVALID' | 'JWKS_BLOCKED' | 'JWKS_TOO_LARGE' | 'TOKEN_ENDPOINT_FAILED';

/**
 * The provider that issued a token could not be reached or answered something unusable (timeout, network, 5xx, a
 * document that is not a key set). Nothing is wrong with the credential: the caller may retry, so this is a 503, not
 * the opaque 401. The `provider` is the configured slug (safe to log); the message is constant and names nobody.
 */
export class IdentityProviderUnavailableError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_UNAVAILABLE';
  constructor(
    readonly provider: string,
    readonly reason: ProviderUnavailableReason,
  ) {
    super('The identity provider is temporarily unavailable');
  }
}

/**
 * F48: the OIDC provider could not answer while a sign-in was being completed (its token endpoint, its key set). The attempt was already spent (it is single use, and so is
 * the code at the provider), so the same return can never succeed: the sign-in must be STARTED AGAIN, never retried. A 503, because nothing is wrong with the caller.
 */
export class SignInMustRestartError extends DomainError {
  readonly code = 'SIGN_IN_RESTART_REQUIRED';
  constructor(
    readonly provider: string,
    readonly reason: ProviderUnavailableReason,
  ) {
    super('The identity provider could not complete the sign-in: start a new sign-in');
  }
}

/**
 * A route that needs agent authentication was reached in a deployment without the signing key: an operator problem,
 * not a caller problem, so it is a 500 and never the 401 that would send the caller looking for a bad credential.
 * `variable` names the missing environment variable for the log; it never reaches the response.
 */
export class AuthenticationNotConfiguredError extends DomainError {
  readonly code = 'AUTHENTICATION_NOT_CONFIGURED';
  constructor(readonly variable: string) {
    super('Authentication is not configured');
  }
}

/**
 * ADR-0052 §4: the setup code a sign-in started with is not a valid code of the organization (wrong, expired, burned; hosted mode accepts none). 401 like any refused
 * sign-in, with its own code so the setup screen that sent it can say the code is wrong without mistaking another refusal (a provider, a redirect URI) for it. A code
 * has 150 random bits: telling it apart reveals nothing worth guessing.
 */
export class SetupCodeRefusedError extends DomainError {
  readonly code = 'SETUP_CODE_INVALID';
  constructor() {
    super('The setup code is not valid');
  }
}

/**
 * SP-13d: just-in-time sign-in by the administrator's own e-mail domain was asked for, but their account keeps no e-mail (the identity that signed them in did not verify
 * one). A state of the account, not of the request: 409. The message names nobody.
 */
export class OwnEmailDomainUnknownError extends DomainError {
  readonly code = 'OWN_EMAIL_DOMAIN_UNKNOWN';
  constructor() {
    super('The account has no verified e-mail domain');
  }
}

/** ADR-0069 §11: a deactivated agent is not invited (a sign-in never reactivates it, ADR-0046 §13). A state of the agent, not of the request: 409. */
export class AgentInactiveError extends DomainError {
  readonly code = 'AGENT_INACTIVE';
  constructor(agentId: string) {
    super(`Agent ${agentId} is not active`);
  }
}

/**
 * ADR-0069 §2: an invitation is bound to a usable code-flow provider of the organization (GOOGLE, GOOGLE_WORKSPACE or OIDC, enabled). An unknown, disabled or deleted
 * provider and a bridge (which has no code flow) are refused alike, naming the field only.
 */
export class InvitationProviderNotAllowedError extends DomainError {
  readonly code = 'INVITATION_PROVIDER_NOT_ALLOWED';
  constructor() {
    super('The provider cannot be used for an invitation', { problemField: { field: 'provider' } });
  }
}

/**
 * ADR-0069 §7: the identity a person signed in with to redeem an invitation already belongs to another agent of the organization (active or deactivated). Refused with its
 * own outcome so the panel can say the account is linked elsewhere, and the invitation stays live for another account: whoever holds a valid invitation was already chosen
 * by an administrator, so telling it apart reveals nothing to a stranger. The message names the provider slug only: never the subject, the e-mail or the other agent.
 */
export class IdentityLinkedToAnotherAgentError extends DomainError {
  readonly code = 'IDENTITY_LINKED_TO_ANOTHER_AGENT';
  constructor(readonly provider: string) {
    super('The account is already linked to another agent');
  }
}
