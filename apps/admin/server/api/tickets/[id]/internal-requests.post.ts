/**
 * «Abrir solicitud a otro producto» (ADR-0110 §2): a ticket in the target product whose requester is this ticket, with a copy of this ticket's public conversation and the marked notes (ADR-0125 §1). Which products
 * take requests, which topics are active and who may open one are the API's.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(openInternalRequestBody, await readBody(event));
  return callApi(event, (client, options) => client.internalRequestsOpen(id, body, options));
});
