export default defineEventHandler(async (event) => {
  const { id } = parseShape(apiKeyParams, getRouterParams(event));
  await callApi(event, (client, options) => client.apiKeysRevoke(id, options));
  return noContent(event);
});
