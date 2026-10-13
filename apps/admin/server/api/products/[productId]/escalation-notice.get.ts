/** The escalation notice to the customer of a product (`GET /v1/products/{productId}/escalation-notice`, ADR-0053): any agent with a role in it reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsEscalationNotice(productId, options));
});
