export default defineEventHandler(async (event) => {
  const { id } = parseShape(agentParams, getRouterParams(event));
  const body = parseShape(linkIdentityBody, await readBody(event));
  await callApi(event, (client, options) => client.agentsLinkIdentity(id, body, options));
  return noContent(event);
});
