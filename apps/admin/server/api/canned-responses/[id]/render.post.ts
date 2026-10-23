/**
 * A quick reply's text for a composer (`POST /v1/canned-responses/{id}/render`, ADR-0078 §5 and §7): its fields resolved, and its files copied as pending uploads of the ticket.
 * Nothing is sent: the text goes into the agent's draft.
 */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(cannedResponseParams, getRouterParams(event));
  const body = parseShape(renderCannedResponseBody, await readBody(event));
  return callApi(event, (client, options) => client.cannedResponsesRender(id, body, options));
});
