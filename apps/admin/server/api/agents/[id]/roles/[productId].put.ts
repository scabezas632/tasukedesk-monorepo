export default defineEventHandler(async (event) => {
  const { id, productId } = parseShape(agentRoleParams, getRouterParams(event));
  const body = parseShape(grantRoleBody, await readBody(event));
  await callApi(event, (client, options) => client.agentsGrantRole(id, productId, body, options));
  return noContent(event);
});
