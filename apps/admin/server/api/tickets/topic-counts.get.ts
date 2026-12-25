/**
 * How many tickets each topic of a product has in a period (`GET /v1/tickets/topic-counts`, ADR-0170 §4). The API counts the ones the list shows this agent; a count carries no ticket data.
 */
export default defineEventHandler((event) => {
  const query = parseShape(ticketTopicCountsQuery, getQuery(event));
  return callApi(event, (client, options) => client.ticketsTopicCounts(query, options));
});
