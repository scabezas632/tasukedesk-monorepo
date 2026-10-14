/** One escalation in full, for whoever may read it (ADR-0055 §1): anyone else gets the API's "not found". */
export default defineEventHandler((event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  return callApi(event, (client, options) => client.escalationsGet(id, options));
});
