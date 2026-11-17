/** ADR-0114 §4: deactivates a product (no new tickets, no widget, no customer sign-in); idempotent. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productsDeactivate(productId, options));
  return noContent(event);
});
