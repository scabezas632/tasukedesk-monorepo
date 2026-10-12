import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * The triage queue is for the members of the triage team of the organization (ADR-0018, ADR-0030 §5), with a role in that team's product. Anybody else, the
 * administrator of the organization included (ADR-0017), and everybody while the organization has no triage team, is refused.
 */
export class TriageNotAllowedError extends DomainError {
  readonly code = 'TRIAGE_NOT_ALLOWED';
  constructor() {
    super('This actor does not work the triage queue');
  }
}

/** ADR-0018: only a ticket in triage is classified. One that has a product already (classified, or opened in one) is not: its product never changes this way. */
export class TicketNotInTriageError extends DomainError {
  readonly code = 'TICKET_NOT_IN_TRIAGE';
  constructor() {
    super('The ticket is not in triage');
  }
}
