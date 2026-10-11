/** A reply to the customer (`POST /v1/tickets/{id}/replies`): scheduled until the end of the product's undo window. The API decides who may reply (golden rule 1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(replyBody, await readBody(event));
  return callApi(event, (client, options) => client.repliesCreate(id, body, options));
});
