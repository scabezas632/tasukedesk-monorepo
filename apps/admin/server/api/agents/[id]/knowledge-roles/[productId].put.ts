/** ADR-0170 §9: gives or changes the role of a person in Dojo, for one product. */
export default defineEventHandler(async (event) => {
  const { id, productId } = parseShape(agentRoleParams, getRouterParams(event));
  const body = parseShape(grantKnowledgeRoleBody, await readBody(event));
  await callApi(event, (client, options) => client.agentsGrantKnowledgeRole(id, productId, body, options));
  return noContent(event);
});
