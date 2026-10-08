export default defineEventHandler(async (event) => {
  const { teamId, agentId } = parseShape(teamMemberParams, getRouterParams(event));
  await callApi(event, (client, options) => client.teamsRemoveMember(teamId, agentId, options));
  return noContent(event);
});
