/** How the replies of a product leave (`GET /v1/products/{productId}/reply-settings`): any agent with a role in it reads them. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsReplySettings(productId, options));
});
