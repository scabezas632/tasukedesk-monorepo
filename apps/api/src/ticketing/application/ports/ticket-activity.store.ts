import type { TicketActivityEntry, TicketActivityPosition } from '../ticket-activity.js';

/** A page reads at least one whole line: any other limit reads nothing, never the whole history. */
export const isPageLimit = (limit: number): boolean => Number.isInteger(limit) && limit >= 1;

export interface TicketActivityPageCriteria {
  readonly ticketId: string;
  /** Rows to read: the use case asks for one more than it shows, to know whether there is a next page. Below one (or not whole), nothing is read. */
  readonly limit: number;
  /** Where the previous page ended; the lines strictly older than it (by instant, then by event id). */
  readonly after?: TicketActivityPosition | undefined;
  /** The escalations whose facts the reader may see (ADR-0067 §4): a line about any other escalation is never read; a line about none always is. */
  readonly escalationIds: readonly string[];
}

/**
 * `ticket_activity` (ADR-0067 §6): the projection of the outbox events into one history per ticket, in the tenant of the context (ADR-0030). One line per ticket
 * and event: appending a line that is already there changes nothing, so a redelivered event writes nothing more. Writes join the ambient transaction (the
 * inbox's of the projection handler).
 */
export interface TicketActivityStore {
  append(entries: readonly TicketActivityEntry[]): Promise<void>;
  /** A page of the ticket's history, newest first: by `occurredAt`, then by event id. A value that is not an id answers nothing. */
  page(criteria: TicketActivityPageCriteria): Promise<readonly TicketActivityEntry[]>;
  /** Every escalation the history of the ticket names, once each: what the use case asks the escalations about before reading a page. */
  escalationIdsOf(ticketId: string): Promise<readonly string[]>;
}
