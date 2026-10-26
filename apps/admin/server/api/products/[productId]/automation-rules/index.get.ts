/** Every automation rule of the product (`GET /v1/products/{productId}/automation-rules`, ADR-0085 §7): the PRODUCT_ADMIN reads them in apply order. */
export default defineEventHandler((event) => {
  const { productId } = parseShape(productParams, getRouterParams(event));
  return callApi(event, (client, options) => client.automationRulesList(productId, options));
});
