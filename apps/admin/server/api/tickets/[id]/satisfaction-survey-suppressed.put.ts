export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(satisfactionSurveySuppressedBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsSetSatisfactionSurveySuppressed(id, body, options));
  return noContent(event);
});
