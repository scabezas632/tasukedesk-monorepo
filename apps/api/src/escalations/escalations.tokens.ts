export const ESCALATION_MODEL = Symbol('EscalationModel');
/** `MongoEscalationRepository`: the escalations and the queue of a team (`EscalationRepository` and `EscalationQueueReader`). */
export const ESCALATION_REPOSITORY = Symbol('EscalationRepository');
/** `MongoEscalationTicketReader`: implements ticketing's `OpenEscalationsReader` (golden rule 6, ADR-0053 §4) and `EscalatedTeamsReader` (ADR-0055 §6). */
export const ESCALATION_TICKET_READER = Symbol('EscalationTicketReader');
/** `EscalatedTickets`: ticketing's side of an escalation, the ticket an actor sees and its synchronization (ADR-0055 §5). */
export const ESCALATED_TICKETS = Symbol('EscalatedTickets');
/** `ReadableEscalationsOfTicket`: implements ticketing's `ReadableEscalations`, which facts of a ticket's history a caller may read (ADR-0067 §4). */
export const ESCALATION_READ_ACCESS = Symbol('EscalationReadAccess');
