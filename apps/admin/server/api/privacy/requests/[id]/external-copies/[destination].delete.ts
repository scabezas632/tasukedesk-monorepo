/** ADR-0191 §7: the copies of that destination are pending again. */
export default defineEventHandler(async (event) => {
  const { id, destination } = parseShape(privacyDestinationParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansPendingOutside(id, destination, options));
  return noContent(event);
});
