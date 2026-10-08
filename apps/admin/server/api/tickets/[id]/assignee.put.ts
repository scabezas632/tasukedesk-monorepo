export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(assigneeBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsAssign(id, body, options));
});
