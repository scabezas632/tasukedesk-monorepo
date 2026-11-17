/** ADR-0115 §3: what relates to a product (tickets and escalations block) and what would be deleted with it, read before deleting or deactivating it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsUsages(productId, options));
});
