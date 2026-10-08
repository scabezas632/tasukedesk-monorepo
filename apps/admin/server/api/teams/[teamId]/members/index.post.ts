export default defineEventHandler(async (event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  const body = parseShape(teamMemberBody, await readBody(event));
  await callApi(event, (client, options) => client.teamsAddMember(teamId, body, options));
  return noContent(event);
});
