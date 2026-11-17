/** ADR-0115 §4: reactivates a product as it was; idempotent. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productsReactivate(productId, options));
  return noContent(event);
});
