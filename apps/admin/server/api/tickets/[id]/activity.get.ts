/**
 * A page of the history of a ticket (ADR-0067 §7): its facts, newest first, as ids and codes the panel names. Who may read the ticket and which escalation facts they see is
 * the API's to decide; the BFF checks the shape and forwards the page or the Problem Details as they are.
 */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const query = parseShape(ticketActivityQuery, getQuery(event));
  return callApi(event, (client, options) => client.ticketsActivity(id, query, options));
});
