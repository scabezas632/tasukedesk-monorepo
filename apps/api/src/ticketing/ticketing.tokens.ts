export const TICKET_MODEL = Symbol('TicketModel');
export const TICKET_REPOSITORY = Symbol('TicketRepository');
/** `TicketTeamOwnershipReader`: implements the products port `TeamTicketOwnershipReader` (ADR-0025). Bound in products through `TicketStoreModule`. */
export const TICKET_TEAM_OWNERSHIP_READER = Symbol('TicketTeamOwnershipReader');
export const MESSAGE_MODEL = Symbol('MessageModel');
export const MESSAGE_REPOSITORY = Symbol('MessageRepository');
export const TICKET_COUNTER_MODEL = Symbol('TicketCounterModel');
/** `TicketNumberSequence`: the counter behind `{PREFIX}-{sequence}` (ADR-0018). */
export const TICKET_NUMBER_SEQUENCE = Symbol('TicketNumberSequence');
