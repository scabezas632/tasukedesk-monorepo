/** ADR-0124 §2, §8: the ticket's Linear issue, the one a move detached (`previous`) and whether one can be created now (`creatable`); whoever may read the ticket. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.linearTicketIssueRead(id, options));
});
