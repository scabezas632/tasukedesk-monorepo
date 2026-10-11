/** The PRODUCT_ADMIN replaces the reply settings of a product (`PUT /v1/products/{productId}/reply-settings`, ADR-0048 §8). */
export default defineEventHandler(async (event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  const body = parseShape(replySettingsBody, await readBody(event));
  await callApi(event, (client, options) => client.productsConfigureReplies(productId, body, options));
  return noContent(event);
});
