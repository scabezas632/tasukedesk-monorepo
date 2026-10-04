import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a message body, a name, an address or an external id (golden rule 7).

/** A field of a ticket that the model refuses. Only its name travels: the value may be personal data. */
export type TicketField =
  | 'number' | 'productId' | 'ownerTeamId' | 'statusId' | 'workflowVersion' | 'priority' | 'topicId' | 'source' | 'externalId' | 'contactId' | 'contact' | 'assigneeId' | 'messageId';

export class InvalidTicketDataError extends DomainError {
  readonly code = 'INVALID_TICKET_DATA';
  constructor(readonly field: TicketField) {
    super(`Invalid ticket data: ${field}`);
  }
}

/**
 * One ticket per product, source and external id (docs/04: intake is idempotent). Raised by the repository, whose unique index is
 * the only race-free check; the message never carries the external id (it is whatever the sender chose).
 */
export class TicketAlreadyExistsError extends DomainError {
  readonly code = 'TICKET_ALREADY_EXISTS';
  constructor(readonly reason: 'EXTERNAL_ID') {
    super('A ticket already exists for that external id');
  }
}

export class InvalidMessageDataError extends DomainError {
  readonly code = 'INVALID_MESSAGE_DATA';
  /** Only the name of the field: the body is whatever a person typed. */
  constructor(readonly field: 'body' | 'ticketId' | 'productId' | 'authorId' | 'messageId') {
    super(`Invalid message data: ${field}`);
  }
}

/**
 * The state the ticket is in does not allow the change: a CLOSED ticket is immutable (docs/03; a customer who writes to one
 * will get a follow-up ticket, which is not built yet), a DISCARDED one takes no replies, transitions or escalations
 * (ADR-0024) and a ticket in triage has no owner team to assign anybody from.
 */
export class TicketNotModifiableError extends DomainError {
  readonly code = 'TICKET_NOT_MODIFIABLE';
  constructor(readonly reason: 'CLOSED' | 'DISCARDED' | 'PENDING_TRIAGE') {
    super(`The ticket cannot be changed: ${reason}`);
  }
}
