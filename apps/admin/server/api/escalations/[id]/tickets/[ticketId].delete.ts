/** Unlinking a ticket from an open escalation, never its origin ticket (ADR-0066 §5): the same people who link; the API decides. */
export default defineEventHandler((event) => {
  const { id, ticketId } = parseShape(escalationTicketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.escalationsUnlink(id, ticketId, options));
});
