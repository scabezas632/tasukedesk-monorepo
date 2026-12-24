/** ADR-0170 §9: removes the role of a person in Dojo; the one they may have in Desk stays. */
export default defineEventHandler(async (event) => {
  const { id, productId } = parseShape(agentRoleParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsRevokeKnowledgeRole(id, productId, options));
  return noContent(event);
});
