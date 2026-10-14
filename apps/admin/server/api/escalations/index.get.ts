import type { EscalationQueue } from '@tasuke/sdk';

/** What the queue shows of the ticket of an escalation: never the customer nor the conversation (golden rule 7). `null` when the API does not name it. */
export interface QueueTicket {
  readonly number: string;
  readonly subject: string | null;
  readonly priority: string;
}

/**
 * The queue of a team (ADR-0055 §1): `GET /v1/escalations` for the agent of this request, and the ticket of each escalation named by its number, what it is about (its subject,
 * or the excerpt of the first customer message, ADR-0039) and its priority, all from the page itself: the API names the tickets of each escalation, so no ticket is read.
 */
export default defineEventHandler((event) => {
  const query = parseShape(escalationQueueQuery, getQuery(event));
  return callApi(event, async (client, options): Promise<EscalationQueue & { tickets: Record<string, QueueTicket | null> }> => {
    const page = await client.escalationsList(query, options);
    const tickets: Record<string, QueueTicket | null> = {};
    for (const item of page.items) {
      for (const id of item.ticketIds) tickets[id] ??= null;
      for (const ticket of item.tickets) tickets[ticket.id] = { number: ticket.number, subject: ticket.subject ?? (ticket.excerpt || null), priority: ticket.priority };
    }
    return { ...page, tickets };
  });
});
