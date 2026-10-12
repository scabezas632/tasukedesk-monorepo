import { DomainError } from '../../shared/kernel/domain-error.js';

/** ADR-0052 §5: `GMAIL_OAUTH_*` are set, and the environment always wins: the client is changed there, not from the panel. */
export class GmailClientManagedByEnvironmentError extends DomainError {
  readonly code = 'GMAIL_CLIENT_MANAGED_BY_ENVIRONMENT';
  constructor() {
    super('The Gmail OAuth client comes from the environment');
  }
}

/** The installation has no address for Google to return to after a consent (no `PUBLIC_URL` and no `GMAIL_OAUTH_REDIRECT_URI`): a client would be unusable. */
export class GmailRedirectUriUnknownError extends DomainError {
  readonly code = 'GMAIL_REDIRECT_URI_UNKNOWN';
  constructor() {
    super('The installation has no redirect URI for Gmail');
  }
}

/** A field of the client is not one Google issues. Names the field, never its value (the secret). */
export class InvalidGmailClientDataError extends DomainError {
  readonly code = 'INVALID_GMAIL_CLIENT_DATA';
  constructor(readonly field: 'clientId' | 'clientSecret') {
    super(`Invalid Gmail client data: ${field}`);
  }
}
