/** ADR-0124 §1: the product's Linear link, or `linked: false`. Its PRODUCT_ADMIN only (the API decides). */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.linearProductLinkLink(productId, options));
});
