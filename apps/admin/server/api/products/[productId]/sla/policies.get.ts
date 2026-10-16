/** The SLA policies of a product (`GET /v1/products/{productId}/sla/policies`, ADR-0060): each with its targets, and the default one. Any agent with a role in the product reads them. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.slaPoliciesList(productId, options));
});
