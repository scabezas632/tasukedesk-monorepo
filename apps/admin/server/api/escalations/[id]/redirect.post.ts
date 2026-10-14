/** Redirecting an escalation to another team of the product, with a reason (ADR-0055 §3): the limit and the teams it can go to are the API's. */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationRedirectBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsRedirect(id, body, options));
});
