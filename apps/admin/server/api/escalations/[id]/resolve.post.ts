/** Resolving an escalation with its note: whoever took it, or a SUPERVISOR of its team (ADR-0055 §1). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationResolutionBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsResolve(id, body, options));
});
