export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(transitionBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsTransition(id, body, options));
});
