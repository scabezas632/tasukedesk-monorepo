/** ADR-0191 §1: one request. */
export default defineEventHandler((event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  return callApi(event, (client, options) => client.personalDataRequestsRead(id, options));
});
