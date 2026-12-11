/** ADR-0142 section 8: how many tickets would pass to the current version and which statuses need a destination there. The product administrator's, as publishing is. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.ticketMigrationsPreview(productId, options));
});
