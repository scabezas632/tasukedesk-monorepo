export default defineEventHandler(async (event) => {
  const { id } = parseShape(identityProviderParams, getRouterParams(event));
  await callApi(event, (client, options) => client.identityProvidersEnable(id, options));
  return noContent(event);
});
