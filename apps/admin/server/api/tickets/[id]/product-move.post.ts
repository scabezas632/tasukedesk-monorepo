/** Moves a ticket to another product (`POST /v1/tickets/{id}/product-move`, ADR-0095): the API discards it as `MOVED` and answers the new ticket's id and number. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(productMoveBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsMoveToProduct(id, body, options));
});
