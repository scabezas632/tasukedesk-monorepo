export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(customerCompanyBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsLinkCompany(id, body, options));
  return noContent(event);
});
