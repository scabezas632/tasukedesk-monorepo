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
    super(`Invalid Gmail client data: ${field}`, { problemField: { field } });
  }
}

/**
 * A new client id needs every connected mailbox disconnected first (a grant belongs to the client that gave it), and some could not be (changed meanwhile). The client
 * was NOT changed: the old one is still in use; the mailboxes already disconnected stay so (reconnected by consent) and a new save tries the rest again. Counts only.
 */
export class GmailClientMailboxesNotDisconnectedError extends DomainError {
  readonly code = 'GMAIL_CLIENT_MAILBOXES_NOT_DISCONNECTED';
  constructor(
    readonly disconnected: number,
    readonly failed: number,
  ) {
    super(`The client was not changed: ${disconnected} mailboxes were disconnected and ${failed} could not be; save again`);
  }
}

/** ADR-0072 §5: the retention takes whole days from 7 to 3650 (no «keep forever»), and the confirmed count is a count. Names the field only. */
export class InvalidAttachmentRetentionDataError extends DomainError {
  readonly code = 'INVALID_ATTACHMENT_RETENTION_DATA';
  constructor(readonly field: 'days' | 'confirmedCount') {
    super(`Invalid attachment retention data: ${field}`, { problemField: { field } });
  }
}
