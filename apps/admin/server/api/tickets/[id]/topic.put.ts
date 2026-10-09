export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(topicBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsChangeTopic(id, body, options));
  return noContent(event);
});
