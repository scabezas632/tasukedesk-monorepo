/** ADR-0124 §1: unlinks the product: its new tickets create no issue and the sync of the existing ones stops. Idempotent. */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  await callApi(event, (client, options) => client.linearProductLinkUnlink(productId, options));
  return noContent(event);
});
