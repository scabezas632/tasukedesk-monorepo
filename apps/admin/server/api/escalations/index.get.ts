import { TasukeApiError } from '@tasuke/sdk';
import type { EscalationQueue } from '@tasuke/sdk';

/** What the queue shows of the ticket of an escalation: never the customer nor the conversation (golden rule 7). `null` when the agent cannot read it. */
export interface QueueTicket {
  readonly number: string;
  readonly subject: string | null;
  readonly priority: string;
}

/** How many tickets of one page are read at once: a page of up to 100 escalations never becomes a burst of hundreds of calls to the API. */
const TICKET_READS = 6;

/**
 * The queue of a team (ADR-0055 §1): `GET /v1/escalations` for the agent of this request, and the ticket of each escalation named by its number, subject and priority, since a row
 * of the queue only carries ids. Each ticket is asked for once, a few at a time. One the API does not show the agent (404) is `null` and its escalation is listed anyway; any other
 * failure (a 5xx, no answer) fails the page, so an outage never looks like a ticket out of reach.
 */
export default defineEventHandler((event) => {
  const query = parseShape(escalationQueueQuery, getQuery(event));
  return callApi(event, async (client, options): Promise<EscalationQueue & { tickets: Record<string, QueueTicket | null> }> => {
    const page = await client.escalationsList(query, options);
    const ids = [...new Set(page.items.flatMap((item) => item.ticketIds))];
    const named = await mapBounded(ids, TICKET_READS, async (id): Promise<[string, QueueTicket | null]> => {
      try {
        const ticket = await client.ticketsGet(id, options);
        return [id, ticket.viewer === 'AGENT' ? { number: ticket.number, subject: ticket.subject, priority: ticket.priority } : null];
      } catch (error) {
        if (error instanceof TasukeApiError && error.status === 404) return [id, null]; // the escalation is the agent's work even when its ticket is not theirs to read
        throw error;
      }
    });
    return { ...page, tickets: Object.fromEntries(named) };
  });
});
