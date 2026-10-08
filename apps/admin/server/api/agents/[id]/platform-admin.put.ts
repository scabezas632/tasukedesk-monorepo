export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  await callApi(event, (client, options) => client.agentsMarkPlatformAdmin(id, options));
  return noContent(event);
});
