import { DomainError } from '../../shared/kernel/domain-error.js';

// The agent identity providers of an organization (ADR-0046). Messages name fields and slugs only: never a URL somebody typed, a subject or an e-mail.

export type IdentityProviderField =
  | 'kind' | 'slug' | 'displayName' | 'issuer' | 'jwksUri' | 'ssoUrl' | 'requireJti' | 'maxTokenAgeSeconds'
  | 'clientId' | 'clientAuthMethod' | 'clientSecret' | 'redirectUris' | 'allowedDomains' | 'jit' | 'accountManagementUrl';

export class InvalidIdentityProviderDataError extends DomainError {
  readonly code = 'INVALID_IDENTITY_PROVIDER_DATA';
  /** `hint`: a constant sentence that says what to do instead (never a value of the request). */
  constructor(
    readonly field: IdentityProviderField,
    hint?: string,
  ) {
    super(`Invalid identity provider data: ${field}${hint === undefined ? '' : `. ${hint}`}`, { problemField: { field } });
  }
}

/** The slug of a provider is unique in its organization FOREVER: a deleted provider keeps it, so identities linked through it never come back to life (ADR-0046 §6). */
export class IdentityProviderSlugTakenError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_SLUG_TAKEN';
  constructor(readonly slug: string) {
    super(`An identity provider with slug ${slug} exists or existed in this organization`);
  }
}

/** Two providers of one organization with one issuer would make the verification ambiguous (ADR-0046 §7). A deleted provider frees its issuer. */
export class IdentityProviderIssuerTakenError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_ISSUER_TAKEN';
  constructor() {
    super('Another identity provider of this organization has the same issuer');
  }
}

/** ADR-0046 §11: the identities linked through a provider were vouched for by its issuer, so the issuer never changes. Another issuer is another provider. */
export class IdentityProviderIssuerImmutableError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_ISSUER_IMMUTABLE';
  constructor() {
    super('The issuer of an identity provider cannot change: create another provider');
  }
}

export class IdentityProviderNotFoundError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_NOT_FOUND';
  constructor() {
    super('The identity provider does not exist');
  }
}

/** A provider of the installation's configuration (`AGENT_IDENTITY_PROVIDERS`) is read-only through the API (ADR-0046 §10): the environment owns it. */
export class IdentityProviderManagedByEnvironmentError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_MANAGED_BY_ENVIRONMENT';
  constructor() {
    super('The identity provider is managed by the configuration of the installation');
  }
}

/** ADR-0046 §11: disabling or deleting it would leave no active tenant admin able to sign in to the organization. */
export class LastAdminSignInProviderError extends DomainError {
  readonly code = 'LAST_ADMIN_SIGN_IN_PROVIDER';
  constructor() {
    super('No active tenant admin could sign in without this identity provider');
  }
}

/** An organization holds at most this many providers (deleted ones aside): the list is small enough to read whole on every sign-in. */
export class IdentityProviderLimitReachedError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An organization can have at most ${limit} identity providers`);
  }
}

/** Why the discovery document of an OIDC provider could not be used (ADR-0046 §1, §9). Constants: they say what failed, never what was read. */
export type DiscoveryFailureReason = 'UNREACHABLE' | 'INVALID_DOCUMENT' | 'ISSUER_MISMATCH' | 'UNSAFE_ENDPOINT' | 'UNSUPPORTED';

/**
 * The issuer's discovery document (`<issuer>/.well-known/openid-configuration`) could not be read, names another issuer, points at endpoints that are not https on public DNS
 * names, or does not offer the flow Tasuke runs. The configuration is refused; the reason (a constant) tells the administrator which.
 */
export class IdentityProviderDiscoveryFailedError extends DomainError {
  readonly code = 'IDENTITY_PROVIDER_DISCOVERY_FAILED';
  constructor(readonly reason: DiscoveryFailureReason) {
    super(`The discovery document of the identity provider cannot be used: ${reason}`);
  }
}

/** ADR-0046 §3: a provider keeps at most a few client keys published (the signing one and those being retired): remove an old one first. */
export class ClientKeyLimitReachedError extends DomainError {
  readonly code = 'CLIENT_KEY_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An identity provider can publish at most ${limit} client keys`);
  }
}

/** The provider has no client key with that id (a provider that does not use `private_key_jwt` has none). */
export class ClientKeyNotFoundError extends DomainError {
  readonly code = 'CLIENT_KEY_NOT_FOUND';
  constructor() {
    super('The client key does not exist');
  }
}

/** The key Tasuke signs its client assertions with cannot be removed: rotate first, then remove the old one once the provider uses the new one. */
export class ClientKeyInUseError extends DomainError {
  readonly code = 'CLIENT_KEY_IN_USE';
  constructor() {
    super('The signing client key cannot be removed: rotate it first');
  }
}
