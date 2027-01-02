/** ADR-0191 §7: tries again what could not be erased in one destination. */
export default defineEventHandler(async (event) => {
  const { id, destination } = parseShape(privacyDestinationParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansRetryOutside(id, destination, options));
  return noContent(event);
});
