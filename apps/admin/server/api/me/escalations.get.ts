import type { EscalationQueue } from '@tasuke/sdk';

/**
 * «Mis derivaciones» (ADR-0056 §5): `GET /v1/me/escalations` for the agent of this request (assigned tickets by default, `scope=team` for every ticket of their help desk teams),
 * with the ticket of each escalation named from the page itself, like a team's queue.
 */
export default defineEventHandler((event) => {
  const query = parseShape(myEscalationsQuery, getQuery(event));
  return callApi(event, async (client, options): Promise<EscalationQueue & { tickets: Record<string, QueueTicket | null> }> => {
    const page = await client.myEscalationsList(query, options);
    return { ...page, tickets: queueTicketsOf(page.items) };
  });
});
