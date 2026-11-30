/** ADR-0124 §2, «Crear issue en Linear»: creates the ticket's issue, or answers the one it has; never a second. Who may ask is the API's to decide (403, 409 reasons). */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.linearTicketIssueCreate(id, options));
});
