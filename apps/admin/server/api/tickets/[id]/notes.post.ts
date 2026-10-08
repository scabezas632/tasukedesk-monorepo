export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(noteBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsAddNote(id, body, options));
});
