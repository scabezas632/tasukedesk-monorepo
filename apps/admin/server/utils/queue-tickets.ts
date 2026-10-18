import type { EscalationSummary, EscalationTicketPriority } from '@tasuke/sdk';

/** What a list of escalations shows of the ticket of an escalation: its number, subject, the start of its first customer message and priority, never the customer (golden rule 7). `null` when the API does not name it. */
export interface QueueTicket {
  readonly number: string;
  readonly subject: string | null;
  readonly excerpt: string;
  readonly priority: EscalationTicketPriority;
}

/**
 * The tickets of a page of escalations, each named by its number, what it is about (its subject and the excerpt of the first customer message, kept apart as the inbox keeps them, ADR-0039) and its priority, all
 * from the page itself: the API names the tickets of each escalation, so no ticket is read. A ticket the API does not name is `null` and its escalation is listed anyway.
 */
export function queueTicketsOf(items: readonly EscalationSummary[]): Record<string, QueueTicket | null> {
  const tickets: Record<string, QueueTicket | null> = {};
  for (const item of items) {
    for (const id of item.ticketIds) tickets[id] ??= null;
    for (const ticket of item.tickets) tickets[ticket.id] = { number: ticket.number, subject: ticket.subject, excerpt: ticket.excerpt, priority: ticket.priority };
  }
  return tickets;
}
