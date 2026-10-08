export default defineEventHandler(async (event) => {
  const { id, productId } = parseShape(agentRoleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsRevokeRole(id, productId, options));
  return noContent(event);
});
