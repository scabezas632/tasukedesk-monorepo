export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(ticketBulletinBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsChangeBulletin(id, body, options));
  return noContent(event);
});
