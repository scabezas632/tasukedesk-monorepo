/** Linking another ticket to an open escalation: the help desk that owns the ticket (ADR-0066 §1); the API decides who and which ticket, and says why it refuses. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationLinkBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsLink(id, body, options));
});
