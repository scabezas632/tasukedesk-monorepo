/** ADR-0114: the time the ticket spent in each status, and the intervals of its origin when it was created by a move; the API decides who may read it (the ticket's read rule). */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.ticketTimeInStatusRead(id, options));
});
