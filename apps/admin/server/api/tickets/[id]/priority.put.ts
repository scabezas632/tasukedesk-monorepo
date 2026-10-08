export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(priorityBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsChangePriority(id, body, options));
  return noContent(event);
});
