export default defineEventHandler(async (event) => {
  const { teamId } = parseShape(teamParams, getRouterParams(event));
  const body = parseShape(nameBody, await readBody(event));
  await callApi(event, (client, options) => client.teamsRename(teamId, body, options));
  return noContent(event);
});
