export default defineEventHandler(async (event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  const body = parseShape(teamLevelBody, await readBody(event));
  await callApi(event, (client, options) => client.teamsChangeLevel(teamId, body, options));
  return noContent(event);
});
