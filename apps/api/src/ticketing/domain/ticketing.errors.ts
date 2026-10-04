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
