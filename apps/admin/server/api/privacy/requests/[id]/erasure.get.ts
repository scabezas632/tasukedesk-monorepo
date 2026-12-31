/** ADR-0191 §4: what the erasure would take. It changes nothing. */
export default defineEventHandler((event) => {
  const { id } = parseShape(privacyRequestParams, getRouterParams(event));
  return callApi(event, (client, options) => client.erasurePlansPreview(id, options));
});
