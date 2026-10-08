export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(discardBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsDiscard(id, body, options));
});
