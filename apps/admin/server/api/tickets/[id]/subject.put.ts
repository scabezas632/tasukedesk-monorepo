export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(subjectBody, await readBody(event));
  await callApi(event, (client, options) => client.ticketsChangeSubject(id, body, options));
  return noContent(event);
});
