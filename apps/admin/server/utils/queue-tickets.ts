import type { EscalationSummary, EscalationTicketPriority } from '@tasuke/sdk';

/** What a list of escalations shows of the ticket of an escalation: its number, subject, the start of its first customer message and priority, never the customer (golden rule 7). `null` when the API does not name it. */
export interface QueueTicket {
  readonly number: string;
  readonly subject: string | null;
  readonly excerpt: string;
  readonly priority: EscalationTicketPriority;
  /** ADR-0155: its topic (`null`: none) and its tags, by id; the panel names them from the product's directory. */
  readonly topicId: string | null;
  readonly tagIds: readonly string[];
  /** ADR-0191 §5: its data are frozen, and its words withheld from whoever may not read them. */
  readonly frozenAt?: string;
  readonly contentWithheld?: true;
}

/**
 * The tickets of a page of escalations, each named by its number, what it is about (its subject and the excerpt of the first customer message, kept apart as the inbox keeps them, ADR-0039), its priority, its topic and its tags (ADR-0155), all
 * from the page itself: the API names the tickets of each escalation, so no ticket is read. A ticket the API does not name is `null` and its escalation is listed anyway.
 */
export function queueTicketsOf(items: readonly EscalationSummary[]): Record<string, QueueTicket | null> {
  const tickets: Record<string, QueueTicket | null> = {};
  for (const item of items) {
    for (const id of item.ticketIds) tickets[id] ??= null;
    for (const ticket of item.tickets) {
      // An API before ADR-0155 sends neither: no topic, no tags.
      const { frozenAt, contentWithheld } = ticket;
      tickets[ticket.id] = {
        number: ticket.number,
        subject: ticket.subject,
        excerpt: ticket.excerpt,
        priority: ticket.priority,
        topicId: ticket.topicId ?? null,
        tagIds: [...(ticket.tagIds ?? [])],
        ...(frozenAt !== undefined && { frozenAt }),
        ...(contentWithheld !== undefined && { contentWithheld }),
      };
    }
  }
  return tickets;
}
