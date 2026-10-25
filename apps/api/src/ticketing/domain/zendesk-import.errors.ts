import { DomainError } from '../../shared/kernel/domain-error.js';

// The Zendesk import of an organization (ADR-0079). Messages name fields, transitions and states only: never a credential, a cursor or a Zendesk id.

/**
 * Why a run refuses its created-since cutoff: it is no date, it is later than now, or it differs from the cutoff of the run it resumes (a cutover pass keeps
 * the cutoff of the pass it continues, ADR-0079 «Actualización (2026-10-25)»).
 */
export type ZendeskImportCreatedSinceRefusal = 'NOT_A_DATE' | 'IN_THE_FUTURE' | 'DIFFERS_FROM_RESUMED_RUN';

/**
 * A field of a run that the model refuses: the start of the export (an empty cursor, a time that is no date), who started it, or its created-since cutoff
 * (with the reason). Names the field and a closed reason, never the value.
 */
export class InvalidZendeskImportRunError extends DomainError {
  readonly code = 'INVALID_ZENDESK_IMPORT_RUN';
  constructor(field: 'start' | 'startedBy');
  constructor(field: 'createdSince', reason: ZendeskImportCreatedSinceRefusal);
  constructor(
    readonly field: 'start' | 'startedBy' | 'createdSince',
    readonly reason?: ZendeskImportCreatedSinceRefusal,
  ) {
    super(`Invalid Zendesk import run: ${field}${reason === undefined ? '' : ` ${reason}`}`, { problemField: reason === undefined ? { field } : { field, reason } });
  }
}

/** ADR-0079 §4: an organization has at most one run queued or running. Raised by the repository, whose unique partial index is the race-free check. */
export class ZendeskImportRunAlreadyActiveError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_RUN_ALREADY_ACTIVE';
  constructor() {
    super('The organization already has a Zendesk import run in progress');
  }
}

/** What a run was asked to do that its state or phase does not allow (a finished run changes no more; items are imported after the collection). */
export type ZendeskImportRunTransition = 'BEGIN' | 'RECORD_PAGE' | 'RECORD_ITEM' | 'COMPLETE' | 'FAIL' | 'CANCEL' | 'REQUEST_CANCEL';

export class ZendeskImportRunStateError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_RUN_STATE_CONFLICT';
  constructor(
    readonly transition: ZendeskImportRunTransition,
    readonly state: string,
  ) {
    super(`A Zendesk import run in state ${state} cannot ${transition}`);
  }
}

/** A field of the Zendesk connection the model refuses (ADR-0079 §2). Names the field, never its value. */
export class InvalidZendeskConnectionError extends DomainError {
  readonly code = 'INVALID_ZENDESK_CONNECTION';
  constructor(readonly field: 'subdomain' | 'email' | 'apiToken' | 'requestsPerMinute') {
    super(`Invalid Zendesk connection: ${field}`, { problemField: { field } });
  }
}

/**
 * Zendesk refused the credentials (ADR-0079 §2): it did not authenticate them (`UNAUTHORIZED`), the account was not found (`NOT_FOUND`) or the token's user is
 * not an administrator (`NOT_ADMIN`). Names the field the administrator should check and a closed reason, never a provider message. An answer that was not
 * the one expected is no refusal of the credentials: `ZendeskUnexpectedResponseError`.
 */
export type ZendeskConnectionRefusal = 'UNAUTHORIZED' | 'NOT_FOUND' | 'NOT_ADMIN';

export class ZendeskConnectionRefusedError extends DomainError {
  readonly code = 'ZENDESK_CONNECTION_REFUSED';
  constructor(readonly reason: ZendeskConnectionRefusal) {
    super(`Zendesk refused the connection: ${reason}`, { problemField: { field: reason === 'NOT_FOUND' ? 'subdomain' : 'apiToken', reason } });
  }
}

/** The organization has no Zendesk connection (never connected, disconnected, or the migration finished). */
export class ZendeskNotConnectedError extends DomainError {
  readonly code = 'ZENDESK_NOT_CONNECTED';
  constructor() {
    super('The organization has no Zendesk connection');
  }
}

/**
 * Zendesk answered something the import does not expect (a changed schema, a malformed or oversized body, a next page on another host, too many pages,
 * `users/me` without a user): the credentials may be fine, so it names no field. A 502, never a provider message.
 */
export class ZendeskUnexpectedResponseError extends DomainError {
  readonly code = 'ZENDESK_UNEXPECTED_RESPONSE';
  constructor() {
    super('Zendesk answered unexpectedly');
  }
}

/** Zendesk could not be reached or answered with a fault (a 5xx, a timeout, its rate limit): nothing was decided, and a new try may succeed. */
export class ZendeskUnavailableError extends DomainError {
  readonly code = 'ZENDESK_UNAVAILABLE';
  constructor() {
    super('Zendesk could not be reached');
  }
}

/** A section of the import's mapping (ADR-0079 §3), as the command's file names it. */
export type ZendeskImportSetupSection = 'brands' | 'groups' | 'customStatuses' | 'priorities';

/** A mapping whose shape the model refuses (a key that is not a Zendesk id, a value that is not an id). Names the section, never a key or a value. */
export class InvalidZendeskImportSetupError extends DomainError {
  readonly code = 'INVALID_ZENDESK_IMPORT_SETUP';
  constructor(readonly section: ZendeskImportSetupSection) {
    super(`Invalid Zendesk import setup: ${section}`, { problemField: { field: section } });
  }
}

/**
 * Why Tasuke refuses a mapping (ADR-0079 §3): a brand's product takes no tickets (unknown, inactive, without a help desk), its mailbox is not a connected
 * mailbox of that product, a group's team or a custom status's status belongs to none of the mapped products.
 */
export type ZendeskImportSetupRefusal = 'PRODUCT_NOT_READY' | 'MAILBOX_NOT_CONNECTED' | 'TEAM_NOT_OF_PRODUCT' | 'STATUS_NOT_OF_PRODUCT';

export class ZendeskImportSetupRefusedError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_SETUP_REFUSED';
  constructor(
    readonly section: Exclude<ZendeskImportSetupSection, 'priorities'>,
    readonly reason: ZendeskImportSetupRefusal,
  ) {
    super(`Zendesk import setup refused: ${section} ${reason}`, { problemField: { field: section, reason } });
  }
}

/** A run needs a saved mapping with at least one brand (ADR-0079 §3). */
export class ZendeskImportSetupIncompleteError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_SETUP_INCOMPLETE';
  constructor() {
    super('The Zendesk import has no mapping with a brand');
  }
}

/** ADR-0079 §7: the migration finished; its mapping and runs are read-only history until the organization connects again. */
export class ZendeskImportFinishedError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_FINISHED';
  constructor() {
    super('The Zendesk migration of the organization is finished');
  }
}

/** No run of the organization has that id (or the id is not one): the same answer, never telling another organization's runs apart. */
export class ZendeskImportRunNotFoundError extends DomainError {
  readonly code = 'ZENDESK_IMPORT_RUN_NOT_FOUND';
  constructor() {
    super('Zendesk import run not found');
  }
}
