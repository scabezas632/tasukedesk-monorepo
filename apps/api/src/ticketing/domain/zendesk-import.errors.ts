import { DomainError } from '../../shared/kernel/domain-error.js';

// The Zendesk import of an organization (ADR-0079). Messages name fields, transitions and states only: never a credential, a cursor or a Zendesk id.

/** A field of a run that the model refuses: the start of the export (an empty cursor, a time that is no date) or who started it. */
export class InvalidZendeskImportRunError extends DomainError {
  readonly code = 'INVALID_ZENDESK_IMPORT_RUN';
  constructor(readonly field: 'start' | 'startedBy') {
    super(`Invalid Zendesk import run: ${field}`, { problemField: { field } });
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
 * Zendesk refused the credentials (ADR-0079 §2): it did not authenticate them (`UNAUTHORIZED`), the account was not found (`NOT_FOUND`), the token's user is not
 * an administrator (`NOT_ADMIN`), or the answer was not the one expected (`UNEXPECTED_RESPONSE`). Names the field the administrator should check and a closed
 * reason, never a provider message.
 */
export type ZendeskConnectionRefusal = 'UNAUTHORIZED' | 'NOT_FOUND' | 'NOT_ADMIN' | 'UNEXPECTED_RESPONSE';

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

/** Zendesk could not be reached or answered with a fault (a 5xx, a timeout, its rate limit): nothing was decided, and a new try may succeed. */
export class ZendeskUnavailableError extends DomainError {
  readonly code = 'ZENDESK_UNAVAILABLE';
  constructor() {
    super('Zendesk could not be reached');
  }
}
