/** ADR-0191 §7: somebody erased by hand these copies of expired tickets, which stopped in one destination for one reason. */
export default defineEventHandler(async (event) => {
  const { destination, reason } = parseShape(expiredCopiesParams, getRouterParams(event));
  const body = parseShape(settleExpiredCopiesBody, await readBody(event));
  await callApi(event, (client, options) => client.expiredCopiesErasedOutside(destination, reason, body, options));
  return noContent(event);
});
