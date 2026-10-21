/** «Relacionar con otro ticket» (ADR-0076 §1): the owner help desk relates two tickets of its product; the API decides who and which tickets, and says why it refuses. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(relatedTicketBody, await readBody(event));
  return callApi(event, (client, options) => client.relatedTicketsRelate(id, body, options));
});
