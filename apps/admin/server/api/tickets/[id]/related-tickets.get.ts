/** The tickets related directly with this one (ADR-0076 §1): the owner help desk reads them, closed and discarded ones included; anyone else gets the API's refusal. */
export default defineEventHandler((event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  return callApi(event, (client, options) => client.relatedTicketsList(id, options));
});
