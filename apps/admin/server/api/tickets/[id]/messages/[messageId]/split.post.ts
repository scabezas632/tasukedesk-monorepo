/**
 * Copies a customer message into a new ticket of the same contact (`POST /v1/tickets/{id}/messages/{messageId}/split`). Without a product it is the split of always, in the
 * ticket's product, and the API gets no body; with one, the new ticket opens in that product with the reason and maybe a topic (ADR-0095 section 10).
 */
export default defineEventHandler(async (event) => {
  const { id, messageId } = parseShape(splitParams, getRouterParams(event));
  const body = parseShape(splitBody, (await readBody(event)) ?? {});
  const request = body.productId === undefined ? undefined : body;
  return callApi(event, (client, options) => client.ticketsSplit(id, messageId, request, options));
});
