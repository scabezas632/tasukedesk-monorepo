/** The acknowledgement of new e-mail tickets of a product (`GET /v1/products/{productId}/acknowledgement`, ADR-0050): any agent with a role in it reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsAcknowledgement(productId, options));
});
