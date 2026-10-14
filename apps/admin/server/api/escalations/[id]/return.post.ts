/** Returning an escalation to the help desk, with a reason (ADR-0055 §2). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(escalationParams, getRouterParams(event));
  const body = parseShape(escalationReturnBody, await readBody(event));
  return callApi(event, (client, options) => client.escalationsReturn(id, body, options));
});
