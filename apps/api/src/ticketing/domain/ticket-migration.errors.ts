import { DomainError } from '../../shared/kernel/domain-error.js';

/** The input of a request to pass tickets to the current workflow that a pass cannot be made from (a value that is none of its types): the field only, never the value. */
export class InvalidTicketMigrationError extends DomainError {
  readonly code = 'INVALID_TICKET_MIGRATION';
  constructor(readonly field: 'productId' | 'toVersion' | 'statusMapping' | 'requestedBy' | 'ticketTotal') {
    super(`Invalid ticket migration: ${field}`, { problemField: { field } });
  }
}

/** ADR-0142 §8: no pass of the organization has that id (or the id is not one, or it belongs to another product): the same answer for each. */
export class TicketMigrationNotFoundError extends DomainError {
  readonly code = 'TICKET_MIGRATION_NOT_FOUND';
  constructor() {
    super('The ticket migration does not exist');
  }
}

/**
 * ADR-0142 §5, §8: one pass runs at a time in a product; `migrationId` is the one that does. A request that lost the race to the unique index of the store does not
 * know it (the transaction that lost cannot read), so it answers without.
 */
export class TicketMigrationInProgressError extends DomainError {
  readonly code = 'TICKET_MIGRATION_IN_PROGRESS';
  constructor(readonly migrationId: string | null = null) {
    super('A ticket migration is already running in this product', migrationId === null ? {} : { problemMembers: { migrationId } });
  }
}

/** ADR-0142 §4, §8: a status that holds tickets and has no way out in the current version needs a destination, and the request chose none. `statusIds` are those statuses. */
export class StatusMappingRequiredError extends DomainError {
  readonly code = 'STATUS_MAPPING_REQUIRED';
  constructor(readonly statusIds: readonly string[]) {
    super('Every status without a way out needs a destination', { problemField: { field: 'statusMapping' }, problemMembers: { statusIds: [...statusIds] } });
  }
}

/** Why a destination (or an origin) of the request is refused (ADR-0142 §4): a closed set, the `reason` of `INVALID_STATUS_MAPPING`. */
export const INVALID_STATUS_MAPPING_REASONS = [
  /** The origin or the destination is not a status of the product. */
  'STATUS_UNKNOWN',
  /** The same origin appears twice. */
  'ORIGIN_DUPLICATED',
  /** The destination was archived: it takes no tickets. */
  'DESTINATION_ARCHIVED',
  /** The destination has no way out in the current version (and holds no sync role). */
  'DESTINATION_WITHOUT_EXIT',
  /** A ticket never goes into CLOSED: a closed ticket is immutable. */
  'DESTINATION_CLOSED',
  /** Passing a version does not resolve tickets: SOLVED only from SOLVED. */
  'DESTINATION_SOLVED_FROM_OTHER_CATEGORY',
] as const;
export type InvalidStatusMappingReason = (typeof INVALID_STATUS_MAPPING_REASONS)[number];

/** ADR-0142 §4, §8: a pair of the mapping that does not hold, with the status that breaks it (`statusId`) and why. */
export class InvalidStatusMappingError extends DomainError {
  readonly code = 'INVALID_STATUS_MAPPING';
  constructor(
    readonly statusId: string,
    readonly mappingReason: InvalidStatusMappingReason,
  ) {
    super(`The status mapping is invalid: ${mappingReason}`, { problemField: { field: 'statusMapping', reason: mappingReason }, problemMembers: { statusId } });
  }
}
