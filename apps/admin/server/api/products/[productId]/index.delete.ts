/** ADR-0114 §3: deletes an inactive product with no tickets or escalations, for the administrator of the organization; the API decides. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  await callApi(event, (client, options) => client.productsDelete(productId, options));
  return noContent(event);
});
