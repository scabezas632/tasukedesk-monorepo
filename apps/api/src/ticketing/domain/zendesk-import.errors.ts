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
