import { DomainError } from '../../shared/kernel/domain-error.js';

// The e-mail channel (ADR-0048). Messages name fields and ids only: never an address, a token or anything of a message.

export type MailboxField = 'address' | 'aliases' | 'productId' | 'plusAddressing' | 'mode' | 'redirectUri' | 'mailboxId';

export class InvalidMailboxDataError extends DomainError {
  readonly code = 'INVALID_MAILBOX_DATA';
  constructor(readonly field: MailboxField) {
    super(`Invalid mailbox data: ${field}`, { problemField: { field } });
  }
}

/** The address or one of the aliases is a mailbox already, of this organization or of another one: an address is unique in the whole installation (ADR-0048 §3). */
export class MailboxAddressTakenError extends DomainError {
  readonly code = 'MAILBOX_ADDRESS_TAKEN';
  constructor() {
    super('One of the addresses is already a mailbox of this installation');
  }
}

/** A product has at most one mailbox, and an organization at most one default mailbox (ADR-0048 §3, P8). */
export class MailboxAlreadyExistsError extends DomainError {
  readonly code = 'MAILBOX_ALREADY_EXISTS';
  constructor(readonly scope: 'PRODUCT' | 'DEFAULT') {
    super(scope === 'PRODUCT' ? 'The product already has a mailbox' : 'The organization already has a default mailbox');
  }
}

export class MailboxNotFoundError extends DomainError {
  readonly code = 'MAILBOX_NOT_FOUND';
  constructor() {
    super('The mailbox does not exist');
  }
}

/** Only the organization's administrator, or a PRODUCT_ADMIN of the mailbox's product, manages a mailbox; the default one, the administrator only (ADR-0048 §2). */
export class MailboxAdministrationNotAllowedError extends DomainError {
  readonly code = 'MAILBOX_ADMINISTRATION_NOT_ALLOWED';
  constructor() {
    super('The actor may not manage this mailbox');
  }
}

/** The installation has no OAuth client for Gmail (`GMAIL_OAUTH_CLIENT_ID`, `GMAIL_OAUTH_CLIENT_SECRET`): a mailbox cannot be connected. */
export class MailboxConnectionNotConfiguredError extends DomainError {
  readonly code = 'MAILBOX_CONNECTION_NOT_CONFIGURED';
  constructor() {
    super('The installation has no OAuth client to connect a mailbox');
  }
}

/**
 * Connecting the mailbox failed: the consent was refused or expired, the account that consented is not the mailbox's address (ADR-0048 §2), the scope was not
 * granted, Gmail refused the fresh grant (`MAILBOX_ACCESS_REFUSED`: the Gmail API is not enabled, or the organization blocks the scope), or the attempt is
 * unknown. One code for all; the reason is for the log (`mailbox_connection_failed`).
 */
export class MailboxConnectionFailedError extends DomainError {
  readonly code = 'MAILBOX_CONNECTION_FAILED';
  constructor(readonly reason: 'UNKNOWN_ATTEMPT' | 'CODE_REJECTED' | 'ADDRESS_MISMATCH' | 'SCOPE_MISSING' | 'NO_REFRESH_TOKEN' | 'MAILBOX_ACCESS_REFUSED') {
    super(`The mailbox could not be connected: ${reason}`);
  }
}

/** Google could not be reached to finish connecting the mailbox (its token endpoint or the Gmail API): the administrator connects again later. */
export class MailboxProviderUnavailableError extends DomainError {
  readonly code = 'MAILBOX_PROVIDER_UNAVAILABLE';
  constructor() {
    super('The mail provider could not be reached');
  }
}
