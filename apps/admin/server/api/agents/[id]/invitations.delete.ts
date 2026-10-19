/** ADR-0069 §5: revokes the live invitation of the agent, if any (204 either way). */
export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsRevokeInvitation(id, options));
  return noContent(event);
});
