/** Stops publishing a client key. The one that signs cannot go (409 CLIENT_KEY_IN_USE). */
export default defineEventHandler(async (event) => {
  const { id, kid } = parseShape(clientKeyParams, getRouterParams(event));
  await callApi(event, (client, options) => client.identityProvidersRemoveKey(id, kid, options));
  return noContent(event);
});
