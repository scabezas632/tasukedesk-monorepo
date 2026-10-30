/** Adds and removes tags of a ticket in one change (`POST /v1/tickets/{id}/tags`, ADR-0091 §2); answers the set it has. Which tags may be added, and who may, is the API's. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(ticketParams, getRouterParams(event));
  const body = parseShape(ticketTagsBody, await readBody(event));
  return callApi(event, (client, options) => client.ticketsChangeTags(id, body, options));
});
