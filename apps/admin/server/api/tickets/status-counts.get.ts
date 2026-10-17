/**
 * The counts of the board's columns (ADR-0064 §5): `GET /v1/tickets/status-counts` with the filters of the list and the statuses to count, for the agent of this request.
 * The API decides what the agent may count, with the same scope as the list; a count carries no ticket data.
 */
export default defineEventHandler((event) => {
  const query = parseShape(ticketStatusCountsQuery, getQuery(event));
  return callApi(event, (client, options) => client.ticketsStatusCounts(query, options));
});
