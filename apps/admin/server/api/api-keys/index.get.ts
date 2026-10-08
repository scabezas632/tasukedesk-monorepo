/** One page of the API keys (`GET /v1/api-keys`, platform admins): label, product, scopes, prefix and use; the API never returns a secret or a hash. */
export default defineEventHandler((event) => {
  const query = parseShape(platformListQuery, getQuery(event));
  return callApi(event, (client, options) => client.apiKeysList(query, options));
});
