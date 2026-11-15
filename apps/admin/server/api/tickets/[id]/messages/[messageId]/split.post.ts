/** Copies a customer message into a new ticket of the same product and contact (`POST /v1/tickets/{id}/messages/{messageId}/split`). */
export default defineEventHandler((event) => {
  const { id, messageId } = parseShape(splitParams, getRouterParams(event));
  return callApi(event, (client, options) => client.ticketsSplit(id, messageId, undefined, options));
});
