/** ADR-0191 §7: somebody erased by hand the copies kept in one destination. */
export default defineEventHandler(async (event) => {
  const { id, destination } = parseShape(privacyDestinationParams, getRouterParams(event));
  await callApi(event, (client, options) => client.erasurePlansErasedOutside(id, destination, options));
  return noContent(event);
});
