/** The SLA of a product (`GET /v1/products/{productId}/sla`, ADR-0058): its calendar, targets and ON_HOLD pause. Any agent with a role in the product reads it. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.productsSla(productId, options));
});
