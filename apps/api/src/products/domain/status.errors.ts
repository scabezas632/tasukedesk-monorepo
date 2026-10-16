import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and reasons only: never a status name (free text chosen by a product admin, golden rule 7).

export class StatusNotFoundError extends DomainError {
  readonly code = 'STATUS_NOT_FOUND';
  constructor() {
    super('The status does not exist in this product');
  }
}

export class InvalidStatusDataError extends DomainError {
  readonly code = 'INVALID_STATUS_DATA';
  constructor(readonly field: 'name' | 'category') {
    super(`Invalid status data: ${field}`, { problemField: { field } });
  }
}

/** Two active statuses of a product never share a name (compared without regard to letter case): people pick them by name. */
export class StatusNameTakenError extends DomainError {
  readonly code = 'STATUS_NAME_TAKEN';
  constructor() {
    super('Another active status of the product already has that name');
  }
}

/** An archived status is history: it is not renamed, and it cannot become the default. */
export class StatusArchivedError extends DomainError {
  readonly code = 'STATUS_ARCHIVED';
  constructor() {
    super('The status is archived');
  }
}

/**
 * ADR-0027: a published workflow version is never rewritten, so a status that the CURRENT version points at cannot be
 * archived from under it. The admin first publishes a version without that status; older versions are history.
 */
export class StatusReferencedByWorkflowError extends DomainError {
  readonly code = 'STATUS_REFERENCED_BY_WORKFLOW';
  constructor() {
    super('The current workflow version points at the status: publish a version without it first');
  }
}

/**
 * ADR-0002, ADR-0020: what keeps a product's catalog usable. The default `NEW` status takes new tickets, a status that
 * holds a sync role is where escalations move tickets, and a category never loses its last active status.
 */
export class StatusArchiveNotAllowedError extends DomainError {
  readonly code = 'STATUS_ARCHIVE_NOT_ALLOWED';
  constructor(readonly reason: 'DEFAULT_NEW' | 'SYNC_ROLE' | 'LAST_IN_CATEGORY') {
    super(`The status cannot be archived: ${reason}`);
  }
}
