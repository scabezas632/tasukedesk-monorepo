import type { EscalationQueue } from '@tasuke/sdk';

/**
 * The queue of a team (ADR-0055 §1): `GET /v1/escalations` for the agent of this request, and the ticket of each escalation named from the page itself (`queueTicketsOf`).
 */
export default defineEventHandler((event) => {
  const query = parseShape(escalationQueueQuery, getQuery(event));
  return callApi(event, async (client, options): Promise<EscalationQueue & { tickets: Record<string, QueueTicket | null> }> => {
    const page = await client.escalationsList(query, options);
    return { ...page, tickets: queueTicketsOf(page.items) };
  });
});
