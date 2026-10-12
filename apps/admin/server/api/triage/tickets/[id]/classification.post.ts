/** `TriageTicket` (ADR-0018): the ticket goes to the product named, with the help desk of that product as its owner. The API checks the rest (who, which product, the version). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(classificationBody, await readBody(event));
  return callApi(event, (client, options) => client.triageClassify(id, body, options));
});
