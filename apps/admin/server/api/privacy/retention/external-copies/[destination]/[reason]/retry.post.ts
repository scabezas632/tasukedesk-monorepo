/** ADR-0191 §7: tries again the copies of expired tickets that stopped in one destination for one reason. */
export default defineEventHandler(async (event) => {
  const { destination, reason } = parseShape(expiredCopiesParams, getRouterParams(event));
  await callApi(event, (client, options) => client.expiredCopiesRetry(destination, reason, options));
  return noContent(event);
});
