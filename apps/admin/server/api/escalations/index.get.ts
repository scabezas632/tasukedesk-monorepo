import type { EscalationQueue } from '@tasuke/sdk';

/** What the queue shows of the ticket of an escalation: never the customer nor the conversation (golden rule 7). `null` when the agent cannot read it. */
export interface QueueTicket {
  readonly number: string;
  readonly subject: string | null;
  readonly priority: string;
}

/**
 * The queue of a team (ADR-0055 §1): `GET /v1/escalations` for the agent of this request, and the ticket of each escalation named by its number, subject and priority, since a row
 * of the queue only carries ids. Each ticket is asked for once; one that cannot be read is `null` and its escalation is listed anyway.
 */
export default defineEventHandler((event) => {
  const query = parseShape(escalationQueueQuery, getQuery(event));
  return callApi(event, async (client, options): Promise<EscalationQueue & { tickets: Record<string, QueueTicket | null> }> => {
    const page = await client.escalationsList(query, options);
    const ids = [...new Set(page.items.flatMap((item) => item.ticketIds))];
    const named = await Promise.all(
      ids.map(async (id): Promise<[string, QueueTicket | null]> => {
        try {
          const ticket = await client.ticketsGet(id, options);
          return [id, ticket.viewer === 'AGENT' ? { number: ticket.number, subject: ticket.subject, priority: ticket.priority } : null];
        } catch {
          return [id, null]; // the escalation is the agent's work even when its ticket cannot be named now
        }
      }),
    );
    return { ...page, tickets: Object.fromEntries(named) };
  });
});
